-- Apply AFTER base (fresh installs), transactions, auth, credit, restock migrations.
-- Atomic and rerunnable. Negative legacy balances/stock abort; reconcile them first.
BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON schema_migrations FROM PUBLIC,anon,authenticated;
GRANT ALL ON schema_migrations TO service_role;
ALTER TABLE transaction_items ADD COLUMN IF NOT EXISTS cost_price NUMERIC(12,2);
ALTER TABLE transaction_items ADD COLUMN IF NOT EXISTS cost_estimated BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE transaction_items ADD COLUMN IF NOT EXISTS affects_stock BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE transaction_items ADD COLUMN IF NOT EXISTS expense_percent NUMERIC NOT NULL DEFAULT 20;
ALTER TABLE transaction_items ADD COLUMN IF NOT EXISTS expense_amount NUMERIC(12,2);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS amount_received NUMERIC(14,2);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS cost_received NUMERIC(14,2);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'pos';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS credit_sale_id UUID REFERENCES credit_sales(id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS checkout_key UUID UNIQUE;

-- Only unique names can safely recover missing product identities. Historic costs
-- cannot be reconstructed exactly: estimates and unknown costs remain visible.
UPDATE transaction_items i SET product_id = p.id FROM products p
WHERE i.product_id IS NULL AND i.product_name = p.name
AND (SELECT count(*) FROM products x WHERE x.name = p.name) = 1;
UPDATE transaction_items i SET cost_price = p.cost_price, cost_estimated = true
FROM products p WHERE i.product_id = p.id AND i.cost_price IS NULL;
UPDATE transaction_items SET cost_estimated = true WHERE cost_price IS NULL;
UPDATE transaction_items SET expense_amount=round((unit_price-cost_price)*quantity*expense_percent/100,2)
WHERE expense_amount IS NULL AND cost_price IS NOT NULL;
UPDATE credit_sales SET amount_paid = total_amount WHERE status = 'paid' AND amount_paid = 0;
UPDATE transactions t SET amount_received = s.revenue, cost_received = s.cost
FROM (SELECT transaction_id, sum(quantity * unit_price) revenue,
  CASE WHEN count(cost_price) = count(*) THEN sum(quantity * cost_price) END cost
  FROM transaction_items GROUP BY transaction_id) s
WHERE t.id = s.transaction_id AND t.amount_received IS NULL;

DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM accounts WHERE balance < 0) THEN
    RAISE EXCEPTION 'Reconcile negative account balances before applying v2';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version='v2') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_nonnegative CHECK(balance >= 0);
    ALTER TABLE products ADD CONSTRAINT products_valid CHECK(stock_quantity >= 0 AND cost_price >= 0 AND sell_price >= 0);
    ALTER TABLE credit_sales ADD CONSTRAINT credit_paid_range CHECK(amount_paid >= 0 AND amount_paid <= total_amount);
  END IF;
END $$;

ALTER TABLE restock_orders ADD COLUMN IF NOT EXISTS funds_debited BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE restock_orders ADD COLUMN IF NOT EXISTS debit_primary NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE restock_orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE restock_orders DROP CONSTRAINT IF EXISTS restock_orders_payment_status_check;
ALTER TABLE restock_orders ADD CONSTRAINT restock_orders_payment_status_check
  CHECK(payment_status IN ('pending','processing','paid','manual','failed','reversed'));
-- v1 debited all restocks on receipt. Preserve that fact; never debit them twice.
UPDATE restock_orders SET funds_debited=true, debit_primary=total_amount-coalesce(borrowed_from_acc2b,0)
WHERE NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version='v2');

ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS payee_name TEXT;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS bank_code TEXT;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS account_number TEXT;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS account_name TEXT;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS paystack_reference TEXT UNIQUE;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS expense_id UUID REFERENCES expenses(id);
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS debit_primary NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS debit_secondary NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS funds_debited BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS restock_paystack_ref ON restock_orders(paystack_reference) WHERE paystack_reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS credit_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), credit_sale_id UUID NOT NULL REFERENCES credit_sales(id),
  amount NUMERIC(12,2) NOT NULL CHECK(amount > 0), cost_amount NUMERIC(12,2) NOT NULL,
  expense_amount NUMERIC(12,2) NOT NULL, reference TEXT NOT NULL UNIQUE,
  transaction_id UUID REFERENCES transactions(id), created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Old settlements are already in transactions and the ledger, so seed payments
-- without posting money or creating a second sale.
INSERT INTO credit_payments(credit_sale_id,amount,cost_amount,expense_amount,reference)
SELECT id,amount_paid,round(cost_price*quantity*amount_paid/total_amount,2),
  round((amount_paid-cost_price*quantity*amount_paid/total_amount)*0.2,2),'legacy_'||id
FROM credit_sales WHERE amount_paid>0 AND total_amount>0
AND NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version='v2') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS sale_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), transaction_item_id UUID NOT NULL REFERENCES transaction_items(id),
  quantity INT NOT NULL CHECK(quantity>0), refund_amount NUMERIC(12,2) NOT NULL,
  cost_amount NUMERIC(12,2) NOT NULL, expense_amount NUMERIC(12,2) NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason))>0), restock BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_trail (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), actor_id UUID,
  action TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT,
  old_data JSONB, new_data JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_trail_created ON audit_trail(created_at DESC);
CREATE INDEX IF NOT EXISTS credit_payments_sale ON credit_payments(credit_sale_id);
CREATE INDEX IF NOT EXISTS sale_returns_item ON sale_returns(transaction_item_id);

CREATE TABLE IF NOT EXISTS pin_attempts(user_id UUID PRIMARY KEY REFERENCES auth.users(id),
  attempts INT NOT NULL DEFAULT 1, window_start TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE pin_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pin_attempts FROM PUBLIC,anon,authenticated;
GRANT ALL ON pin_attempts TO service_role;
CREATE OR REPLACE FUNCTION consume_pin_attempt(p_user_id UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n INT;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server verification required'; END IF;
  INSERT INTO pin_attempts(user_id) VALUES(p_user_id) ON CONFLICT(user_id) DO UPDATE
    SET attempts=CASE WHEN pin_attempts.window_start<now()-interval '15 minutes' THEN 1 ELSE pin_attempts.attempts+1 END,
    window_start=CASE WHEN pin_attempts.window_start<now()-interval '15 minutes' THEN now() ELSE pin_attempts.window_start END
    RETURNING attempts INTO n;
  RETURN n<=5;
END $$;
REVOKE ALL ON FUNCTION consume_pin_attempt(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION consume_pin_attempt(UUID) TO service_role;
CREATE OR REPLACE FUNCTION bootstrap_admin(p_user_id UUID,p_full_name TEXT,p_pin_hash TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server setup required'; END IF;
  PERFORM pg_advisory_xact_lock(74812026);
  IF EXISTS(SELECT 1 FROM user_profiles) THEN RAISE EXCEPTION 'An admin already exists. Ask them to add your profile.'; END IF;
  INSERT INTO user_profiles(id,full_name,role,pin_hash) VALUES(p_user_id,p_full_name,'admin',p_pin_hash);
END $$;
REVOKE ALL ON FUNCTION bootstrap_admin(UUID,TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION bootstrap_admin(UUID,TEXT,TEXT) TO service_role;

CREATE OR REPLACE FUNCTION app_role() RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT role FROM user_profiles WHERE id=auth.uid()
$$;
CREATE OR REPLACE FUNCTION app_require_role(p_manager BOOLEAN DEFAULT false) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
  IF auth.role()='service_role' THEN RETURN; END IF;
  IF auth.uid() IS NULL OR app_role() IS NULL OR (p_manager AND app_role() NOT IN ('admin','manager')) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION app_lock_accounts() RETURNS VOID LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
  PERFORM id FROM accounts ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM accounts WHERE id IN ('ACC_1','ACC_2A','ACC_2B','ACC_3')) <> 4 THEN
    RAISE EXCEPTION 'Required ledger accounts are missing';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION app_post(p_account TEXT,p_delta NUMERIC,p_description TEXT) RETURNS VOID
LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
  IF p_delta=0 THEN RETURN; END IF;
  UPDATE accounts SET balance=balance+p_delta WHERE id=p_account AND balance+p_delta>=0;
  IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient funds in %',p_account; END IF;
  INSERT INTO ledger_entries(account_id,type,amount,description)
  VALUES(p_account,CASE WHEN p_delta>0 THEN 'CREDIT' ELSE 'DEBIT' END,abs(p_delta),p_description);
END $$;
CREATE OR REPLACE FUNCTION app_allocate(p_revenue NUMERIC,p_cost NUMERIC,p_expense NUMERIC,p_description TEXT)
RETURNS VOID LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
  PERFORM app_post('ACC_1',p_revenue,p_description);
  PERFORM app_post('ACC_2A',p_cost,p_description);
  PERFORM app_post('ACC_2B',p_revenue-p_cost-p_expense,p_description);
  PERFORM app_post('ACC_3',p_expense,p_description);
END $$;

CREATE OR REPLACE FUNCTION log_sale_movement() RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
  IF NEW.product_id IS NOT NULL AND NEW.affects_stock THEN
    INSERT INTO stock_movements(product_id,product_name,movement_type,quantity_change,unit_cost,unit_price,reference_id)
    VALUES(NEW.product_id,NEW.product_name,'sale',-NEW.quantity,NEW.cost_price,NEW.unit_price,NEW.transaction_id);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION process_checkout_cart(p_items JSONB,p_customer_name TEXT,
  p_checkout_key UUID DEFAULT NULL,p_expense_percent NUMERIC DEFAULT 20) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE item RECORD; product RECORD; tx UUID; revenue NUMERIC:=0; cost NUMERIC:=0;
BEGIN
  PERFORM app_require_role(); PERFORM app_lock_accounts();
  IF p_checkout_key IS NOT NULL THEN
    SELECT id INTO tx FROM transactions WHERE checkout_key=p_checkout_key;
    IF FOUND THEN RETURN tx; END IF;
  END IF;
  IF nullif(trim(p_customer_name),'') IS NULL OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN
    RAISE EXCEPTION 'Customer and cart are required';
  END IF;
  IF jsonb_array_length(p_items)=0 OR jsonb_array_length(p_items)>100
    OR p_expense_percent IS NULL OR p_expense_percent<0 OR p_expense_percent>100 THEN
    RAISE EXCEPTION 'Invalid cart or expense percentage';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) x WHERE
    x->>'product_id' IS NULL OR coalesce(x->>'quantity','') !~ '^[1-9][0-9]*$') THEN
    RAISE EXCEPTION 'Each cart quantity must be a positive integer';
  END IF;
  INSERT INTO transactions(customer_name,checkout_key) VALUES(trim(p_customer_name),p_checkout_key) RETURNING id INTO tx;
  FOR item IN SELECT (x->>'product_id')::UUID product_id,sum((x->>'quantity')::INT)::INT quantity
    FROM jsonb_array_elements(p_items) x GROUP BY 1 ORDER BY 1 LOOP
    SELECT * INTO product FROM products WHERE id=item.product_id FOR UPDATE;
    IF NOT FOUND OR product.stock_quantity<item.quantity THEN RAISE EXCEPTION 'Insufficient stock'; END IF;
    IF product.sell_price<product.cost_price THEN RAISE EXCEPTION 'Selling below cost is not supported'; END IF;
    INSERT INTO transaction_items(transaction_id,product_id,product_name,quantity,unit_price,cost_price,expense_percent,expense_amount)
    VALUES(tx,product.id,product.name,item.quantity,product.sell_price,product.cost_price,p_expense_percent,
      round((revenue-cost+(product.sell_price-product.cost_price)*item.quantity)*p_expense_percent/100,2)
      -round((revenue-cost)*p_expense_percent/100,2));
    UPDATE products SET stock_quantity=stock_quantity-item.quantity WHERE id=product.id;
    revenue:=revenue+product.sell_price*item.quantity; cost:=cost+product.cost_price*item.quantity;
  END LOOP;
  UPDATE transactions SET amount_received=revenue,cost_received=cost WHERE id=tx;
  PERFORM app_allocate(revenue,cost,round((revenue-cost)*p_expense_percent/100,2),'POS '||tx);
  RETURN tx;
END $$;
CREATE OR REPLACE FUNCTION process_checkout(p_product_id UUID,p_quantity INT,p_customer_name TEXT,p_expense_percent NUMERIC DEFAULT 20)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
  RETURN process_checkout_cart(jsonb_build_array(jsonb_build_object('product_id',p_product_id,'quantity',p_quantity)),p_customer_name,NULL,p_expense_percent);
END $$;

CREATE OR REPLACE FUNCTION record_credit_sale(p_product_id UUID,p_quantity INT,p_customer_name TEXT,
  p_due_date DATE DEFAULT NULL,p_notes TEXT DEFAULT NULL,p_customer_email TEXT DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE product RECORD; credit UUID;
BEGIN
  PERFORM app_require_role();
  IF nullif(trim(p_customer_name),'') IS NULL OR p_quantity IS NULL OR p_quantity<=0 THEN RAISE EXCEPTION 'Customer and positive quantity are required'; END IF;
  SELECT * INTO product FROM products WHERE id=p_product_id FOR UPDATE;
  IF NOT FOUND OR product.stock_quantity<p_quantity THEN RAISE EXCEPTION 'Insufficient stock'; END IF;
  IF product.sell_price<=0 OR product.sell_price<product.cost_price THEN RAISE EXCEPTION 'Invalid selling price'; END IF;
  UPDATE products SET stock_quantity=stock_quantity-p_quantity WHERE id=p_product_id;
  INSERT INTO credit_sales(customer_name,customer_email,product_id,product_name,quantity,unit_price,cost_price,total_amount,due_date,notes)
  VALUES(trim(p_customer_name),p_customer_email,product.id,product.name,p_quantity,product.sell_price,product.cost_price,product.sell_price*p_quantity,p_due_date,p_notes)
  RETURNING id INTO credit; RETURN credit;
END $$;

CREATE OR REPLACE FUNCTION record_credit_payment(p_credit_sale_id UUID,p_amount NUMERIC,
  p_reference TEXT DEFAULT NULL,p_expense_percent NUMERIC DEFAULT 20) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sale RECORD; existing RECORD; tx UUID; payment UUID; cost NUMERIC; expense NUMERIC; paid_cost NUMERIC; paid_expense NUMERIC; ref TEXT;
BEGIN
  PERFORM app_require_role(); PERFORM app_lock_accounts();
  SELECT * INTO sale FROM credit_sales WHERE id=p_credit_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credit sale not found'; END IF;
  ref:=coalesce(nullif(trim(p_reference),''),'manual_'||gen_random_uuid());
  SELECT * INTO existing FROM credit_payments WHERE reference=ref;
  IF FOUND THEN
    IF existing.credit_sale_id<>p_credit_sale_id OR existing.amount<>p_amount THEN RAISE EXCEPTION 'Payment reference already used'; END IF;
    RETURN existing.id;
  END IF;
  IF sale.status<>'outstanding' OR p_amount IS NULL OR p_amount<=0 OR p_amount<>round(p_amount,2)
    OR p_amount>sale.total_amount-sale.amount_paid OR p_expense_percent IS NULL OR p_expense_percent<>20 THEN
    RAISE EXCEPTION 'Payment must be positive and no greater than the outstanding balance (20%% reserve)';
  END IF;
  SELECT coalesce(sum(cost_amount),0),coalesce(sum(expense_amount),0) INTO paid_cost,paid_expense FROM credit_payments WHERE credit_sale_id=sale.id;
  -- Cumulative rounding makes the final payment allocate every last kobo exactly.
  cost:=round(sale.cost_price*sale.quantity*(sale.amount_paid+p_amount)/sale.total_amount,2)-paid_cost;
  expense:=round(((sale.amount_paid+p_amount)-round(sale.cost_price*sale.quantity*(sale.amount_paid+p_amount)/sale.total_amount,2))*0.2,2)-paid_expense;
  INSERT INTO transactions(customer_name,amount_received,cost_received,source,credit_sale_id)
    VALUES(sale.customer_name||' (credit payment)',p_amount,cost,'credit_payment',sale.id) RETURNING id INTO tx;
  PERFORM app_allocate(p_amount,cost,expense,'Credit payment '||ref);
  INSERT INTO credit_payments(credit_sale_id,amount,cost_amount,expense_amount,reference,transaction_id,created_by)
    VALUES(sale.id,p_amount,cost,expense,ref,tx,auth.uid()) RETURNING id INTO payment;
  UPDATE credit_sales SET amount_paid=amount_paid+p_amount,
    status=CASE WHEN amount_paid+p_amount=total_amount THEN 'paid' ELSE 'outstanding' END,
    resolved_at=CASE WHEN amount_paid+p_amount=total_amount THEN now() ELSE NULL END WHERE id=sale.id;
  RETURN payment;
END $$;
CREATE OR REPLACE FUNCTION settle_credit_sale(p_credit_sale_id UUID,p_expense_percent NUMERIC DEFAULT 20) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sale RECORD;
BEGIN
  PERFORM app_require_role(); PERFORM app_lock_accounts();
  SELECT * INTO sale FROM credit_sales WHERE id=p_credit_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credit sale not found'; END IF;
  RETURN record_credit_payment(sale.id,sale.total_amount-sale.amount_paid,NULL,p_expense_percent);
END $$;
CREATE OR REPLACE FUNCTION write_off_credit_sale(p_credit_sale_id UUID,p_reason TEXT DEFAULT NULL) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
  PERFORM app_require_role(true);
  IF nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Write-off reason is required'; END IF;
  UPDATE credit_sales SET status='written_off',write_off_reason=trim(p_reason),resolved_at=now()
  WHERE id=p_credit_sale_id AND status='outstanding';
  IF NOT FOUND THEN RAISE EXCEPTION 'Credit sale already resolved or missing'; END IF;
END $$;

CREATE OR REPLACE FUNCTION record_restock(p_vendor_id UUID,p_product_id UUID,p_quantity INT,p_total_amount NUMERIC,
  p_new_sell_price NUMERIC DEFAULT NULL,p_note TEXT DEFAULT NULL,p_payment_ref TEXT DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE product RECORD; unit_cost NUMERIC; new_sell NUMERIC; vendor_name TEXT; restock UUID;
BEGIN
  PERFORM app_require_role(true);
  IF p_quantity IS NULL OR p_quantity<=0 OR p_total_amount IS NULL OR p_total_amount<=0
    OR p_total_amount<>round(p_total_amount,2) THEN RAISE EXCEPTION 'Invalid restock quantity or amount'; END IF;
  IF p_payment_ref IS NOT NULL THEN RAISE EXCEPTION 'Record receipt first, then confirm payment'; END IF;
  SELECT * INTO product FROM products WHERE id=p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
  SELECT name INTO vendor_name FROM vendors WHERE id=p_vendor_id;
  IF p_vendor_id IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION 'Vendor not found'; END IF;
  unit_cost:=round(p_total_amount/p_quantity,2); new_sell:=coalesce(p_new_sell_price,product.sell_price);
  IF new_sell<unit_cost THEN RAISE EXCEPTION 'Selling price must cover the new cost'; END IF;
  INSERT INTO restock_orders(vendor_id,vendor_name,product_id,product_name,quantity,unit_cost,total_amount,
    old_cost_price,new_cost_price,old_sell_price,new_sell_price,note)
  VALUES(p_vendor_id,vendor_name,product.id,product.name,p_quantity,unit_cost,p_total_amount,
    product.cost_price,unit_cost,product.sell_price,new_sell,p_note) RETURNING id INTO restock;
  UPDATE products SET stock_quantity=stock_quantity+p_quantity,cost_price=unit_cost,sell_price=new_sell WHERE id=product.id;
  INSERT INTO stock_movements(product_id,product_name,movement_type,quantity_change,unit_cost,unit_price,reference_id,note)
    VALUES(product.id,product.name,'restock',p_quantity,unit_cost,new_sell,restock,p_note);
  RETURN restock;
END $$;

-- Debit at confirmed manual payment, or reserve at payout initiation. A definitive
-- failure/reversal releases the reservation; uncertain network results retain it.
CREATE OR REPLACE FUNCTION pay_restock(p_order_id UUID,p_manual BOOLEAN DEFAULT true) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o RECORD; primary_amount NUMERIC; secondary_amount NUMERIC; ref TEXT;
BEGIN
  PERFORM app_require_role(true);
  IF p_manual IS NULL THEN RAISE EXCEPTION 'Payment method is required'; END IF;
  IF NOT p_manual AND auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server payout required'; END IF;
  PERFORM app_lock_accounts(); SELECT * INTO o FROM restock_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Restock not found'; END IF;
  IF o.payment_status IN ('paid','manual','processing') THEN RAISE EXCEPTION 'Payment already recorded or processing'; END IF;
  primary_amount:=o.debit_primary; secondary_amount:=o.borrowed_from_acc2b;
  IF NOT o.funds_debited THEN
    SELECT least(balance,o.total_amount) INTO primary_amount FROM accounts WHERE id='ACC_2A';
    secondary_amount:=o.total_amount-primary_amount;
    PERFORM app_post('ACC_2A',-primary_amount,'Restock payment '||o.id);
    PERFORM app_post('ACC_2B',-secondary_amount,'Restock shortfall '||o.id);
  END IF;
  ref:=CASE WHEN p_manual THEN NULL ELSE coalesce(o.paystack_reference,'restock_'||o.id) END;
  UPDATE restock_orders SET funds_debited=true,debit_primary=primary_amount,borrowed_from_acc2b=secondary_amount,
    payment_status=CASE WHEN p_manual THEN 'manual' ELSE 'processing' END,paystack_reference=ref,
    paid_at=CASE WHEN p_manual THEN now() END WHERE id=o.id;
  RETURN ref;
END $$;

-- Expenses are submitted for approval; no funds leave until approved.
DROP FUNCTION IF EXISTS record_expense_entry(TEXT,TEXT,NUMERIC);
CREATE FUNCTION record_expense_entry(p_category TEXT,p_description TEXT,p_amount NUMERIC) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE request_id UUID;
BEGIN
  PERFORM app_require_role();
  IF p_amount IS NULL OR p_amount<=0 OR p_amount<>round(p_amount,2) OR nullif(trim(p_description),'') IS NULL
    OR nullif(trim(p_category),'') IS NULL THEN RAISE EXCEPTION 'Invalid expense'; END IF;
  INSERT INTO approval_requests(requested_by,type,amount,source_account,description,category)
  VALUES(auth.uid(),'expense',p_amount,'ACC_3',trim(p_description),trim(p_category)) RETURNING id INTO request_id;
  RETURN request_id;
END $$;

CREATE OR REPLACE FUNCTION resolve_approval(p_id UUID,p_actor UUID,p_approve BOOLEAN,p_payout BOOLEAN DEFAULT false)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r RECORD; primary_amount NUMERIC; secondary_amount NUMERIC:=0; exp UUID; ref TEXT;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server approval required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM user_profiles WHERE id=p_actor AND role IN ('admin','manager')) THEN RAISE EXCEPTION 'Manager role required'; END IF;
  PERFORM set_config('app.actor_id',p_actor::TEXT,true);
  PERFORM app_lock_accounts(); SELECT * INTO r FROM approval_requests WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR r.status<>'pending' THEN RAISE EXCEPTION 'Request missing or already resolved'; END IF;
  IF NOT p_approve THEN
    UPDATE approval_requests SET status='denied',approved_by=p_actor,resolved_at=now() WHERE id=p_id; RETURN NULL;
  END IF;
  IF r.amount<=0 OR r.source_account NOT IN ('ACC_2A','ACC_2B','ACC_3') THEN RAISE EXCEPTION 'Invalid amount or source account'; END IF;
  IF p_payout AND (nullif(r.bank_code,'') IS NULL OR coalesce(r.account_number,'') !~ '^[0-9]{10}$'
    OR nullif(r.account_name,'') IS NULL) THEN RAISE EXCEPTION 'Verified payee bank details required'; END IF;
  SELECT least(balance,r.amount) INTO primary_amount FROM accounts WHERE id=r.source_account;
  IF r.source_account='ACC_3' THEN secondary_amount:=r.amount-primary_amount;
  ELSIF primary_amount<r.amount THEN RAISE EXCEPTION 'Insufficient source funds'; END IF;
  PERFORM app_post(r.source_account,-primary_amount,'Approved request '||r.id);
  PERFORM app_post('ACC_2B',-secondary_amount,'Expense shortfall '||r.id);
  IF r.type='expense' THEN
    INSERT INTO expenses(category,description,amount,is_loan_from_acc2b)
    VALUES(coalesce(r.category,'General'),r.description,r.amount,secondary_amount>0) RETURNING id INTO exp;
  END IF;
  ref:=CASE WHEN p_payout THEN 'approval_'||r.id END;
  UPDATE approval_requests SET status='approved',approved_by=p_actor,resolved_at=now(),expense_id=exp,
    debit_primary=primary_amount,debit_secondary=secondary_amount,funds_debited=true,
    payment_status=CASE WHEN p_payout THEN 'processing' ELSE 'manual' END,paystack_reference=ref WHERE id=p_id;
  RETURN ref;
END $$;

CREATE OR REPLACE FUNCTION reconcile_payout(p_reference TEXT,p_status TEXT,p_amount NUMERIC) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o RECORD; r RECORD;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server reconciliation required'; END IF;
  IF p_status NOT IN ('success','failed','reversed') THEN RETURN; END IF;
  PERFORM app_lock_accounts();
  SELECT * INTO o FROM restock_orders WHERE paystack_reference=p_reference FOR UPDATE;
  IF FOUND THEN
    IF o.total_amount<>p_amount THEN RAISE EXCEPTION 'Payout amount mismatch'; END IF;
    IF p_status='success' THEN
      IF o.payment_status='paid' THEN RETURN; END IF;
      IF NOT o.funds_debited THEN RAISE EXCEPTION 'Payout requires reconciliation: reservation released'; END IF;
      UPDATE restock_orders SET payment_status='paid',paid_at=now() WHERE id=o.id;
    ELSE
      IF o.payment_status='paid' AND p_status='failed' THEN RETURN; END IF;
      IF o.funds_debited THEN
        PERFORM app_post('ACC_2A',o.debit_primary,'Payout release '||p_reference);
        PERFORM app_post('ACC_2B',o.borrowed_from_acc2b,'Payout release '||p_reference);
      END IF;
      UPDATE restock_orders SET payment_status=p_status,funds_debited=false,paid_at=NULL WHERE id=o.id;
    END IF; RETURN;
  END IF;
  SELECT * INTO r FROM approval_requests WHERE paystack_reference=p_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF r.amount<>p_amount THEN RAISE EXCEPTION 'Payout amount mismatch'; END IF;
  IF p_status='success' THEN
    IF r.payment_status='paid' THEN RETURN; END IF;
    IF NOT r.funds_debited THEN RAISE EXCEPTION 'Payout requires reconciliation: reservation released'; END IF;
    UPDATE approval_requests SET payment_status='paid' WHERE id=r.id;
  ELSE
    IF r.payment_status='paid' AND p_status='failed' THEN RETURN; END IF;
    IF r.funds_debited THEN
      PERFORM app_post(r.source_account,r.debit_primary,'Payout release '||p_reference);
      PERFORM app_post('ACC_2B',r.debit_secondary,'Payout release '||p_reference);
      DELETE FROM expenses WHERE id=r.expense_id;
    END IF;
    UPDATE approval_requests SET payment_status=p_status,funds_debited=false,expense_id=NULL WHERE id=r.id;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION record_sale_return(p_item_id UUID,p_quantity INT,p_reason TEXT,p_restock BOOLEAN DEFAULT true)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE i RECORD; returned INT; refund NUMERIC; cost NUMERIC; expense NUMERIC; result UUID;
BEGIN
  PERFORM app_require_role(true); PERFORM app_lock_accounts();
  SELECT * INTO i FROM transaction_items WHERE id=p_item_id FOR UPDATE;
  IF NOT FOUND OR NOT i.affects_stock OR i.cost_price IS NULL THEN RAISE EXCEPTION 'Return requires a POS item with a known cost snapshot'; END IF;
  IF p_quantity IS NULL OR p_quantity<=0 OR nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Positive quantity and reason required'; END IF;
  SELECT coalesce(sum(quantity),0) INTO returned FROM sale_returns WHERE transaction_item_id=i.id;
  IF returned+p_quantity>i.quantity THEN RAISE EXCEPTION 'Return quantity exceeds sold quantity'; END IF;
  refund:=i.unit_price*p_quantity; cost:=i.cost_price*p_quantity;
  expense:=round(i.expense_amount*(returned+p_quantity)/i.quantity,2)
    -round(i.expense_amount*returned/i.quantity,2);
  PERFORM app_allocate(-refund,-cost,-expense,'Refund '||i.id);
  INSERT INTO sale_returns(transaction_item_id,quantity,refund_amount,cost_amount,expense_amount,reason,restock,created_by)
    VALUES(i.id,p_quantity,refund,cost,expense,trim(p_reason),p_restock,auth.uid()) RETURNING id INTO result;
  IF p_restock THEN
    IF i.product_id IS NULL THEN RAISE EXCEPTION 'Deleted product cannot be restocked'; END IF;
    UPDATE products SET stock_quantity=stock_quantity+p_quantity WHERE id=i.product_id;
    INSERT INTO stock_movements(product_id,product_name,movement_type,quantity_change,unit_cost,unit_price,reference_id,note)
      VALUES(i.product_id,i.product_name,'return',p_quantity,i.cost_price,i.unit_price,result,p_reason);
  END IF;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION adjust_stock(p_product_id UUID,p_quantity_change INT,p_reason TEXT) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p RECORD; result UUID;
BEGIN
  PERFORM app_require_role(true);
  IF p_quantity_change IS NULL OR p_quantity_change=0 OR nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Nonzero quantity and reason required'; END IF;
  SELECT * INTO p FROM products WHERE id=p_product_id FOR UPDATE;
  IF NOT FOUND OR p.stock_quantity+p_quantity_change<0 THEN RAISE EXCEPTION 'Invalid product or insufficient stock'; END IF;
  UPDATE products SET stock_quantity=stock_quantity+p_quantity_change WHERE id=p.id;
  INSERT INTO stock_movements(product_id,product_name,movement_type,quantity_change,unit_cost,reference_id,note)
    VALUES(p.id,p.name,'adjustment',p_quantity_change,p.cost_price,p.id,trim(p_reason)) RETURNING id INTO result;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION log_audit() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE old_row JSONB; new_row JSONB;
BEGIN
  IF TG_OP<>'INSERT' THEN old_row:=to_jsonb(OLD)-'pin_hash'-'account_number'; END IF;
  IF TG_OP<>'DELETE' THEN new_row:=to_jsonb(NEW)-'pin_hash'-'account_number'; END IF;
  INSERT INTO audit_trail(actor_id,action,table_name,record_id,old_data,new_data)
    VALUES(coalesce(auth.uid(),nullif(current_setting('app.actor_id',true),'')::UUID),TG_OP,TG_TABLE_NAME,coalesce(new_row->>'id',old_row->>'id'),old_row,new_row);
  RETURN coalesce(NEW,OLD);
END $$;

-- Remove permissive MVP policies and require authenticated staff. Money tables
-- are immutable from the browser; writes go through the checked RPCs above.
DO $$ DECLARE tab TEXT; policy RECORD; fn RECORD; BEGIN
  FOREACH tab IN ARRAY ARRAY['products','accounts','ledger_entries','expenses','transactions','transaction_items',
    'user_profiles','approval_requests','credit_sales','credit_payments','vendors','restock_orders','stock_movements','sale_returns','audit_trail'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
    FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=tab LOOP
      EXECUTE format('DROP POLICY %I ON %I',policy.policyname,tab);
    END LOOP;
    EXECUTE format('CREATE POLICY staff_read ON %I FOR SELECT TO authenticated USING (app_role() IS NOT NULL)',tab);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated',tab);
    EXECUTE format('GRANT SELECT ON %I TO authenticated',tab);
    EXECUTE format('GRANT ALL ON %I TO service_role',tab);
    IF tab<>'audit_trail' THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON %I',tab);
      EXECUTE format('CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION log_audit()',tab);
    END IF;
  END LOOP;
  -- Also revoke legacy overloads, so no old unchecked RPC remains accessible.
  FOR fn IN SELECT oid::regprocedure signature FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND (proname IN ('process_checkout','record_expense_entry','record_credit_sale','settle_credit_sale','write_off_credit_sale','record_restock')
      OR proname IN ('process_checkout_cart','record_credit_payment','pay_restock','resolve_approval','reconcile_payout','record_sale_return','adjust_stock')
      OR proname LIKE 'app_%' OR proname IN ('log_audit','log_sale_movement','log_credit_movement')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',fn.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',fn.signature);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION process_checkout_cart(JSONB,TEXT,UUID,NUMERIC),process_checkout(UUID,INT,TEXT,NUMERIC),
  record_credit_sale(UUID,INT,TEXT,DATE,TEXT,TEXT),record_credit_payment(UUID,NUMERIC,TEXT,NUMERIC),
  settle_credit_sale(UUID,NUMERIC),write_off_credit_sale(UUID,TEXT),record_restock(UUID,UUID,INT,NUMERIC,NUMERIC,TEXT,TEXT),
  pay_restock(UUID,BOOLEAN),record_expense_entry(TEXT,TEXT,NUMERIC),record_sale_return(UUID,INT,TEXT,BOOLEAN),adjust_stock(UUID,INT,TEXT)
TO authenticated;
REVOKE SELECT ON user_profiles FROM authenticated;
GRANT SELECT(id,full_name,role,created_at) ON user_profiles TO authenticated;
CREATE POLICY manager_products ON products FOR ALL TO authenticated USING(app_role() IN ('admin','manager')) WITH CHECK(app_role() IN ('admin','manager'));
CREATE POLICY manager_vendors ON vendors FOR ALL TO authenticated USING(app_role() IN ('admin','manager')) WITH CHECK(app_role() IN ('admin','manager'));
GRANT INSERT,UPDATE,DELETE ON products,vendors TO authenticated;
CREATE POLICY staff_submit_approval ON approval_requests FOR INSERT TO authenticated
  WITH CHECK(requested_by=auth.uid() AND app_role() IS NOT NULL AND status='pending' AND NOT funds_debited
    AND approved_by IS NULL AND resolved_at IS NULL AND expense_id IS NULL AND paystack_reference IS NULL
    AND debit_primary=0 AND debit_secondary=0 AND payment_status='pending' AND amount>0);
GRANT INSERT ON approval_requests TO authenticated;
-- PIN hashes are exclusively server-readable. Role assignment also stays server-side.
CREATE OR REPLACE FUNCTION get_report_summary(p_from TIMESTAMPTZ DEFAULT '-infinity',p_to TIMESTAMPTZ DEFAULT 'infinity')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_revenue NUMERIC; v_costs NUMERIC; v_refunds NUMERIC; v_refunded_cost NUMERIC; v_unknown_cost INT; v_estimates INT; result JSONB;
BEGIN
  PERFORM app_require_role();
  IF p_from IS NULL OR p_to IS NULL OR p_from>=p_to THEN RAISE EXCEPTION 'Invalid reporting period'; END IF;
  SELECT coalesce(sum(amount_received),0),coalesce(sum(cost_received),0),count(*) FILTER(WHERE cost_received IS NULL)
  INTO v_revenue,v_costs,v_unknown_cost FROM transactions WHERE created_at>=p_from AND created_at<p_to;
  SELECT coalesce(sum(refund_amount),0),coalesce(sum(cost_amount),0) INTO v_refunds,v_refunded_cost
    FROM sale_returns WHERE created_at>=p_from AND created_at<p_to;
  SELECT count(*) INTO v_estimates FROM transaction_items i JOIN transactions t ON t.id=i.transaction_id
    WHERE t.created_at>=p_from AND t.created_at<p_to AND i.cost_estimated;
  result:=jsonb_build_object('revenue',v_revenue-v_refunds,'refunds',v_refunds,'cost',v_costs-v_refunded_cost,
    'gross_profit',CASE WHEN v_unknown_cost=0 THEN v_revenue-v_refunds-v_costs+v_refunded_cost END,
    'unknown_cost_transactions',v_unknown_cost,'estimated_cost_items',v_estimates,
    'transaction_count',(SELECT count(*) FROM transactions WHERE created_at>=p_from AND created_at<p_to),
    'expenses',(SELECT coalesce(sum(amount),0) FROM expenses WHERE created_at>=p_from AND created_at<p_to),
    'outstanding_credit',(SELECT coalesce(sum(total_amount-amount_paid),0) FROM credit_sales WHERE status='outstanding'),
    'overdue_credit',(SELECT coalesce(sum(total_amount-amount_paid),0) FROM credit_sales WHERE status='outstanding' AND due_date<(now() AT TIME ZONE 'Africa/Lagos')::date),
    'credit_collected',(SELECT coalesce(sum(amount),0) FROM credit_payments WHERE created_at>=p_from AND created_at<p_to),
    'bad_debt',(SELECT coalesce(sum(total_amount-amount_paid),0) FROM credit_sales WHERE status='written_off' AND resolved_at>=p_from AND resolved_at<p_to),
    'restock_received',(SELECT coalesce(sum(total_amount),0) FROM restock_orders WHERE created_at>=p_from AND created_at<p_to),
    'restock_paid',(SELECT coalesce(sum(total_amount),0) FROM restock_orders WHERE payment_status IN ('paid','manual') AND coalesce(paid_at,created_at)>=p_from AND coalesce(paid_at,created_at)<p_to),
    'restock_payable',(SELECT coalesce(sum(total_amount),0) FROM restock_orders WHERE payment_status NOT IN ('paid','manual')),
    'inventory_value',(SELECT coalesce(sum(cost_price*stock_quantity),0) FROM products),
    'stock_units',(SELECT coalesce(sum(stock_quantity),0) FROM products),
    'low_stock',(SELECT count(*) FROM products WHERE stock_quantity<5),
    'out_of_stock',(SELECT count(*) FROM products WHERE stock_quantity=0),
    'stock_movements',(SELECT coalesce(jsonb_object_agg(movement_type,qty),'{}') FROM
      (SELECT movement_type,sum(quantity_change) qty FROM stock_movements WHERE created_at>=p_from AND created_at<p_to GROUP BY movement_type) s),
    'accounts',(SELECT coalesce(jsonb_object_agg(id,balance),'{}') FROM accounts),
    'monthly_revenue',(SELECT coalesce(jsonb_agg(jsonb_build_object('month',period,'revenue',m.revenue) ORDER BY period),'[]') FROM
      (SELECT period,sum(amount) revenue FROM (
        SELECT to_char(created_at AT TIME ZONE 'Africa/Lagos','YYYY-MM') AS period,amount_received amount FROM transactions WHERE created_at>=p_from AND created_at<p_to
        UNION ALL SELECT to_char(created_at AT TIME ZONE 'Africa/Lagos','YYYY-MM'),-refund_amount FROM sale_returns WHERE created_at>=p_from AND created_at<p_to
      ) all_money GROUP BY period) m),
    'top_products',(SELECT coalesce(jsonb_agg(row_to_json(s)),'[]') FROM (
      SELECT product_name,sum(sales.revenue) revenue FROM (
        SELECT i.product_name,i.quantity*i.unit_price revenue FROM transaction_items i JOIN transactions t ON t.id=i.transaction_id WHERE t.created_at>=p_from AND t.created_at<p_to
        UNION ALL SELECT c.product_name,p.amount FROM credit_payments p JOIN credit_sales c ON c.id=p.credit_sale_id WHERE p.created_at>=p_from AND p.created_at<p_to AND p.transaction_id IS NOT NULL
        UNION ALL SELECT i.product_name,-r.refund_amount FROM sale_returns r JOIN transaction_items i ON i.id=r.transaction_item_id WHERE r.created_at>=p_from AND r.created_at<p_to
      ) sales GROUP BY product_name ORDER BY sum(sales.revenue) DESC LIMIT 5) s));
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION get_report_summary(TIMESTAMPTZ,TIMESTAMPTZ) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION get_report_summary(TIMESTAMPTZ,TIMESTAMPTZ) TO authenticated,service_role;
INSERT INTO schema_migrations(version) VALUES('v2') ON CONFLICT DO NOTHING;
COMMIT;
