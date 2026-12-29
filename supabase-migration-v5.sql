BEGIN;

CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL CHECK(length(trim(name))>0),
  phone TEXT, email TEXT, credit_limit NUMERIC(12,2) CHECK(credit_limit>=0), notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS customers_identity ON customers(lower(name),coalesce(phone,''),coalesce(email,''));

CREATE TABLE IF NOT EXISTS credit_sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  credit_sale_id UUID NOT NULL REFERENCES credit_sales(id),
  product_id UUID REFERENCES products(id) ON DELETE SET NULL, product_name TEXT NOT NULL,
  quantity INT NOT NULL CHECK(quantity>0), unit_price NUMERIC(12,2) NOT NULL, cost_price NUMERIC(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS credit_sale_items_sale ON credit_sale_items(credit_sale_id);

CREATE TABLE IF NOT EXISTS credit_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), credit_sale_item_id UUID NOT NULL REFERENCES credit_sale_items(id),
  quantity INT NOT NULL CHECK(quantity>0), amount NUMERIC(12,2) NOT NULL, refund_amount NUMERIC(12,2) NOT NULL CHECK(refund_amount>=0),
  cost_amount NUMERIC(12,2) NOT NULL, expense_amount NUMERIC(12,2) NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason))>0), restock BOOLEAN NOT NULL, return_key UUID UNIQUE,
  created_by UUID REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE credit_sales ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES customers(id),
  ADD COLUMN IF NOT EXISTS total_cost NUMERIC(12,2), ADD COLUMN IF NOT EXISTS sale_key UUID UNIQUE;
ALTER TABLE credit_sales ALTER COLUMN unit_price DROP NOT NULL, ALTER COLUMN cost_price DROP NOT NULL;
ALTER TABLE credit_sales DROP CONSTRAINT IF EXISTS credit_sales_status_check;
ALTER TABLE credit_sales ADD CONSTRAINT credit_sales_status_check CHECK(status IN ('outstanding','paid','written_off','returned'));
CREATE INDEX IF NOT EXISTS credit_sales_customer ON credit_sales(customer_id);

DROP TRIGGER IF EXISTS trg_log_credit_movement ON credit_sales;
DROP TRIGGER IF EXISTS trg_log_credit_movement ON credit_sale_items;
DROP TRIGGER IF EXISTS trg_audit ON credit_sales;
DROP TRIGGER IF EXISTS trg_audit ON customers;
DROP TRIGGER IF EXISTS trg_audit ON credit_sale_items;

INSERT INTO customers(name,email)
SELECT DISTINCT ON (lower(trim(customer_name)),lower(trim(customer_email))) trim(customer_name),lower(trim(customer_email))
FROM credit_sales WHERE customer_id IS NULL AND trim(customer_name)<>'' AND trim(customer_email)<>''
ORDER BY lower(trim(customer_name)),lower(trim(customer_email)),created_at DESC
ON CONFLICT DO NOTHING;
INSERT INTO customers(name)
SELECT DISTINCT ON (lower(trim(customer_name))) coalesce(nullif(trim(customer_name),''),'Unknown customer')
FROM credit_sales s WHERE customer_id IS NULL AND (trim(customer_name)='' OR (coalesce(trim(customer_email),'')=''
  AND (SELECT count(*) FROM customers c WHERE lower(c.name)=lower(trim(s.customer_name)))<>1))
ORDER BY lower(trim(customer_name)),created_at DESC
ON CONFLICT DO NOTHING;
UPDATE credit_sales s SET customer_id=(SELECT id FROM customers c
  WHERE lower(c.name)=lower(coalesce(nullif(trim(s.customer_name),''),'Unknown customer'))
    AND (c.email=lower(trim(s.customer_email)) OR coalesce(trim(s.customer_email),'')='' OR trim(s.customer_name)='')
  ORDER BY c.email IS NOT NULL,c.created_at LIMIT 1)
WHERE customer_id IS NULL;
ALTER TABLE credit_sales ALTER COLUMN customer_id SET NOT NULL;
UPDATE credit_sales s SET customer_name=c.name,customer_email=c.email FROM customers c
WHERE c.id=s.customer_id AND s.status='outstanding' AND (s.customer_name,s.customer_email) IS DISTINCT FROM (c.name,c.email);

INSERT INTO credit_sale_items(credit_sale_id,product_id,product_name,quantity,unit_price,cost_price)
SELECT id,product_id,product_name,quantity,unit_price,cost_price FROM credit_sales WHERE total_cost IS NULL;
UPDATE credit_sales SET total_cost=cost_price*quantity WHERE total_cost IS NULL;
ALTER TABLE credit_sales ALTER COLUMN total_cost SET NOT NULL;

DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='credit_returns' AND column_name='credit_sale_id') THEN
    DROP TRIGGER IF EXISTS trg_audit ON credit_returns;
    ALTER TABLE credit_returns ADD COLUMN credit_sale_item_id UUID REFERENCES credit_sale_items(id),
      ADD COLUMN amount NUMERIC(12,2), ADD COLUMN return_key UUID UNIQUE;
    UPDATE credit_returns r SET credit_sale_item_id=i.id,amount=i.unit_price*r.quantity
      FROM credit_sale_items i WHERE i.credit_sale_id=r.credit_sale_id;
    UPDATE credit_sales SET total_amount=0,total_cost=0,amount_paid=0 WHERE status='returned';
    ALTER TABLE credit_returns ALTER COLUMN credit_sale_item_id SET NOT NULL,
      ALTER COLUMN amount SET NOT NULL, DROP COLUMN credit_sale_id;
    ALTER TABLE credit_sales DROP COLUMN IF EXISTS return_reason;
    DROP FUNCTION IF EXISTS return_credit_sale(UUID,TEXT,BOOLEAN);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS credit_returns_item ON credit_returns(credit_sale_item_id);

DO $$ DECLARE tab TEXT; BEGIN
  FOREACH tab IN ARRAY ARRAY['customers','credit_sale_items','credit_returns','credit_sales'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
    EXECUTE format('DROP POLICY IF EXISTS staff_read ON %I',tab);
    EXECUTE format('CREATE POLICY staff_read ON %I FOR SELECT TO authenticated USING (app_role() IS NOT NULL)',tab);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated',tab);
    EXECUTE format('GRANT SELECT ON %I TO authenticated',tab);
    EXECUTE format('GRANT ALL ON %I TO service_role',tab);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON %I',tab);
    EXECUTE format('CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION log_audit()',tab);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION log_credit_movement() RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
  INSERT INTO stock_movements(product_id,product_name,movement_type,quantity_change,unit_cost,unit_price,reference_id)
    VALUES(NEW.product_id,NEW.product_name,'credit_sale',-NEW.quantity,NEW.cost_price,NEW.unit_price,NEW.credit_sale_id);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_log_credit_movement AFTER INSERT ON credit_sale_items FOR EACH ROW EXECUTE FUNCTION log_credit_movement();

CREATE OR REPLACE FUNCTION list_customers() RETURNS TABLE(id UUID,name TEXT,phone TEXT,email TEXT,credit_limit NUMERIC,
  notes TEXT,owed NUMERIC,overdue NUMERIC) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$ BEGIN
  PERFORM app_require_role();
  RETURN QUERY SELECT c.id,c.name,c.phone,c.email,c.credit_limit,c.notes,coalesce(sum(s.total_amount-s.amount_paid),0),
    coalesce(sum(s.total_amount-s.amount_paid) FILTER(WHERE s.due_date<app_today()),0)
  FROM customers c LEFT JOIN credit_sales s ON s.customer_id=c.id AND s.status='outstanding' GROUP BY c.id;
END $$;

CREATE OR REPLACE FUNCTION save_customer(p_id UUID,p_name TEXT,p_phone TEXT DEFAULT NULL,p_email TEXT DEFAULT NULL,
  p_credit_limit NUMERIC DEFAULT NULL,p_notes TEXT DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE old_limit NUMERIC; v_phone TEXT:=nullif(regexp_replace(p_phone,'[ ()-]','','g'),''); v_email TEXT:=app_email(p_email); result UUID;
BEGIN
  PERFORM app_require_role();
  IF nullif(trim(p_name),'') IS NULL THEN RAISE EXCEPTION 'Customer name is required'; END IF;
  IF v_phone !~ '^\+?[0-9]{7,15}$' THEN RAISE EXCEPTION 'Enter a valid phone number'; END IF;
  IF p_credit_limit<0 OR p_credit_limit<>round(p_credit_limit,2) THEN RAISE EXCEPTION 'Enter a valid credit limit'; END IF;
  IF p_id IS NOT NULL THEN
    SELECT credit_limit INTO old_limit FROM customers WHERE id=p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found'; END IF;
  END IF;
  IF p_credit_limit IS DISTINCT FROM old_limit AND app_role() NOT IN ('admin','manager') THEN
    RAISE EXCEPTION 'Only a manager or admin can change the credit limit';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO customers(name,phone,email,credit_limit,notes)
      VALUES(trim(p_name),v_phone,v_email,p_credit_limit,nullif(trim(p_notes),'')) RETURNING id INTO result;
    RETURN result;
  END IF;
  UPDATE customers SET name=trim(p_name),phone=v_phone,email=v_email,credit_limit=p_credit_limit,notes=nullif(trim(p_notes),'') WHERE id=p_id;
  UPDATE credit_sales SET customer_name=trim(p_name),customer_email=v_email WHERE customer_id=p_id AND status='outstanding'
    AND (customer_name,customer_email) IS DISTINCT FROM (trim(p_name),v_email);
  RETURN p_id;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'A customer with the same name, phone and email already exists';
END $$;

DROP FUNCTION IF EXISTS record_credit_sale(UUID,INT,TEXT,DATE,TEXT,TEXT);
DROP FUNCTION IF EXISTS record_credit_sale(UUID,INT,TEXT,DATE,TEXT);
CREATE OR REPLACE FUNCTION record_credit_sale(p_items JSONB,p_customer_id UUID,p_due_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,p_key UUID DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE customer RECORD; item RECORD; product RECORD; lines JSONB:='[]'; credit UUID; total NUMERIC:=0; cost NUMERIC:=0; units INT:=0; owed NUMERIC;
BEGIN
  PERFORM app_require_role();
  SELECT * INTO customer FROM customers WHERE id=p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose a customer'; END IF;
  SELECT id INTO credit FROM credit_sales WHERE sale_key=p_key;
  IF FOUND THEN RETURN credit; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Add between 1 and 100 products'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) i WHERE i->>'product_id' IS NULL OR coalesce(i->>'quantity','') !~ '^[1-9][0-9]{0,8}$') THEN
    RAISE EXCEPTION 'Each product needs a positive whole quantity'; END IF;
  IF p_due_date<app_today() THEN RAISE EXCEPTION 'The due date cannot be in the past'; END IF;
  FOR item IN SELECT (i->>'product_id')::UUID product_id,sum((i->>'quantity')::INT)::INT quantity
    FROM jsonb_array_elements(p_items) i GROUP BY 1 ORDER BY 1 LOOP
    SELECT * INTO product FROM products WHERE id=item.product_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
    IF product.stock_quantity<item.quantity THEN RAISE EXCEPTION 'Insufficient stock for %',product.name; END IF;
    IF product.sell_price<=0 OR product.sell_price<product.cost_price THEN RAISE EXCEPTION 'Invalid selling price for %',product.name; END IF;
    UPDATE products SET stock_quantity=stock_quantity-item.quantity WHERE id=product.id;
    lines:=lines||jsonb_build_object('product_id',product.id,'product_name',product.name,'quantity',item.quantity,
      'unit_price',product.sell_price,'cost_price',product.cost_price);
    total:=total+product.sell_price*item.quantity; cost:=cost+product.cost_price*item.quantity; units:=units+item.quantity;
  END LOOP;
  SELECT coalesce(sum(total_amount-amount_paid),0) INTO owed FROM credit_sales WHERE customer_id=customer.id AND status='outstanding';
  IF owed+total>customer.credit_limit THEN
    RAISE EXCEPTION 'This goes over the credit limit of ₦% for %, who already owes ₦%',to_char(customer.credit_limit,'FM999,999,999,990.00'),
      customer.name,to_char(owed,'FM999,999,999,990.00');
  END IF;
  INSERT INTO credit_sales(customer_id,customer_name,customer_email,product_name,quantity,total_amount,total_cost,due_date,notes,sale_key)
  VALUES(customer.id,customer.name,customer.email,(SELECT string_agg(l->>'product_name',', ') FROM jsonb_array_elements(lines) l),
    units,total,cost,p_due_date,nullif(trim(p_notes),''),p_key) RETURNING id INTO credit;
  INSERT INTO credit_sale_items(credit_sale_id,product_id,product_name,quantity,unit_price,cost_price)
    SELECT credit,l.* FROM jsonb_to_recordset(lines) l(product_id UUID,product_name TEXT,quantity INT,unit_price NUMERIC,cost_price NUMERIC);
  RETURN credit;
END $$;

DROP FUNCTION IF EXISTS update_credit_sale(UUID,TEXT,TEXT,DATE,TEXT);
CREATE OR REPLACE FUNCTION update_credit_sale(p_credit_sale_id UUID,p_due_date DATE,p_notes TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sale RECORD;
BEGIN
  PERFORM app_require_role();
  SELECT * INTO sale FROM credit_sales WHERE id=p_credit_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credit sale not found'; END IF;
  IF p_due_date IS DISTINCT FROM sale.due_date THEN
    IF app_role() NOT IN ('admin','manager') THEN RAISE EXCEPTION 'Only a manager or admin can change the due date'; END IF;
    IF sale.status<>'outstanding' THEN RAISE EXCEPTION 'This credit sale is closed, so its due date cannot change'; END IF;
    IF p_due_date<app_today() THEN RAISE EXCEPTION 'The due date cannot be in the past'; END IF;
  END IF;
  UPDATE credit_sales SET due_date=p_due_date,notes=nullif(trim(p_notes),'') WHERE id=sale.id;
END $$;

CREATE OR REPLACE FUNCTION app_credit_split(p_credit_sale_id UUID,p_paid NUMERIC,p_total NUMERIC,p_total_cost NUMERIC,
  OUT cost NUMERIC,OUT expense NUMERIC) LANGUAGE plpgsql SET search_path=public AS $$
DECLARE earned NUMERIC:=CASE WHEN p_total=0 THEN 0 ELSE round(p_total_cost*p_paid/p_total,2) END;
BEGIN
  SELECT earned-coalesce(sum(moved.cost),0),round((p_paid-earned)*0.2,2)-coalesce(sum(moved.expense),0) INTO cost,expense FROM (
    SELECT cost_amount cost,expense_amount expense FROM credit_payments WHERE credit_sale_id=p_credit_sale_id
    UNION ALL SELECT -r.cost_amount,-r.expense_amount FROM credit_returns r JOIN credit_sale_items i ON i.id=r.credit_sale_item_id
      WHERE i.credit_sale_id=p_credit_sale_id) moved;
END $$;

CREATE OR REPLACE FUNCTION record_credit_payment(p_credit_sale_id UUID,p_amount NUMERIC,
  p_reference TEXT DEFAULT NULL,p_expense_percent NUMERIC DEFAULT 20) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sale RECORD; existing RECORD; split RECORD; tx UUID; payment UUID; ref TEXT;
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
  SELECT * INTO split FROM app_credit_split(sale.id,sale.amount_paid+p_amount,sale.total_amount,sale.total_cost);
  INSERT INTO transactions(customer_name,amount_received,cost_received,source,credit_sale_id)
    VALUES(sale.customer_name||' (credit payment)',p_amount,split.cost,'credit_payment',sale.id) RETURNING id INTO tx;
  PERFORM app_allocate(p_amount,split.cost,split.expense,'Credit payment '||ref);
  INSERT INTO credit_payments(credit_sale_id,amount,cost_amount,expense_amount,reference,transaction_id,created_by)
    VALUES(sale.id,p_amount,split.cost,split.expense,ref,tx,auth.uid()) RETURNING id INTO payment;
  UPDATE credit_sales SET amount_paid=amount_paid+p_amount,
    status=CASE WHEN amount_paid+p_amount=total_amount THEN 'paid' ELSE 'outstanding' END,
    resolved_at=CASE WHEN amount_paid+p_amount=total_amount THEN now() ELSE NULL END WHERE id=sale.id;
  RETURN payment;
END $$;

CREATE OR REPLACE FUNCTION record_credit_return(p_item_id UUID,p_quantity INT,p_reason TEXT,p_restock BOOLEAN DEFAULT true,
  p_refund NUMERIC DEFAULT NULL,p_key UUID DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE i RECORD; sale RECORD; existing RECORD; split RECORD; returned INT; value NUMERIC; new_total NUMERIC; new_cost NUMERIC; new_paid NUMERIC; result UUID;
BEGIN
  PERFORM app_require_role(true); PERFORM app_lock_accounts();
  SELECT * INTO i FROM credit_sale_items WHERE id=p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credit sale item not found'; END IF;
  SELECT * INTO sale FROM credit_sales WHERE id=i.credit_sale_id FOR UPDATE;
  SELECT * INTO existing FROM credit_returns WHERE return_key=p_key;
  IF FOUND THEN
    IF (existing.credit_sale_item_id,existing.quantity,existing.restock) IS DISTINCT FROM (p_item_id,p_quantity,p_restock) THEN
      RAISE EXCEPTION 'This return was already recorded. Close the form and check the sale.';
    END IF;
    RETURN existing.id;
  END IF;
  IF sale.status='written_off' THEN RAISE EXCEPTION 'A written-off sale cannot take returns'; END IF;
  IF EXISTS(SELECT 1 FROM credit_payments WHERE credit_sale_id=sale.id AND transaction_id IS NULL) THEN
    RAISE EXCEPTION 'This sale was paid before credit returns existed. Return its goods on the Returns page.';
  END IF;
  IF p_quantity IS NULL OR p_quantity<=0 OR nullif(trim(p_reason),'') IS NULL OR p_restock IS NULL THEN RAISE EXCEPTION 'Positive quantity and reason required'; END IF;
  SELECT coalesce(sum(quantity),0) INTO returned FROM credit_returns WHERE credit_sale_item_id=i.id;
  IF returned+p_quantity>i.quantity THEN RAISE EXCEPTION 'Return quantity exceeds sold quantity'; END IF;
  value:=i.unit_price*p_quantity; new_total:=sale.total_amount-value; new_cost:=sale.total_cost-i.cost_price*p_quantity;
  new_paid:=least(sale.amount_paid,new_total);
  IF p_refund<>sale.amount_paid-new_paid THEN RAISE EXCEPTION 'The debt changed while this form was open. Close it and open it again.'; END IF;
  SELECT * INTO split FROM app_credit_split(sale.id,new_paid,new_total,new_cost);
  PERFORM app_allocate(new_paid-sale.amount_paid,split.cost,split.expense,'Credit return '||i.id);
  INSERT INTO credit_returns(credit_sale_item_id,quantity,amount,refund_amount,cost_amount,expense_amount,reason,restock,return_key,created_by)
    VALUES(i.id,p_quantity,value,sale.amount_paid-new_paid,-split.cost,-split.expense,trim(p_reason),p_restock,p_key,auth.uid()) RETURNING id INTO result;
  UPDATE credit_sales SET total_amount=new_total,total_cost=new_cost,amount_paid=new_paid,
    status=CASE WHEN new_total=0 THEN 'returned' WHEN new_paid=new_total THEN 'paid' ELSE 'outstanding' END,
    resolved_at=CASE WHEN new_paid=new_total THEN coalesce(resolved_at,now()) END WHERE id=sale.id;
  IF p_restock THEN
    IF i.product_id IS NULL THEN RAISE EXCEPTION 'Deleted product cannot be restocked'; END IF;
    UPDATE products SET stock_quantity=stock_quantity+p_quantity WHERE id=i.product_id;
    INSERT INTO stock_movements(product_id,product_name,movement_type,quantity_change,unit_cost,unit_price,reference_id,note)
      VALUES(i.product_id,i.product_name,'return',p_quantity,i.cost_price,i.unit_price,result,trim(p_reason));
  END IF;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION get_report_summary(p_from TIMESTAMPTZ DEFAULT '-infinity',p_to TIMESTAMPTZ DEFAULT 'infinity')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_revenue NUMERIC; v_costs NUMERIC; v_refunds NUMERIC; v_refunded_cost NUMERIC; v_unknown_cost INT; v_estimates INT; result JSONB;
BEGIN
  PERFORM app_require_role();
  IF p_from IS NULL OR p_to IS NULL OR p_from>=p_to THEN RAISE EXCEPTION 'Invalid reporting period'; END IF;
  SELECT coalesce(sum(amount_received),0),coalesce(sum(cost_received),0),count(*) FILTER(WHERE cost_received IS NULL)
  INTO v_revenue,v_costs,v_unknown_cost FROM transactions WHERE created_at>=p_from AND created_at<p_to;
  SELECT coalesce(sum(refund_amount),0),coalesce(sum(cost_amount),0) INTO v_refunds,v_refunded_cost FROM (
    SELECT refund_amount,cost_amount,created_at FROM sale_returns
    UNION ALL SELECT refund_amount,cost_amount,created_at FROM credit_returns) refunds
  WHERE created_at>=p_from AND created_at<p_to;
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
        UNION ALL SELECT to_char(created_at AT TIME ZONE 'Africa/Lagos','YYYY-MM'),-refund_amount FROM credit_returns WHERE created_at>=p_from AND created_at<p_to
      ) all_money GROUP BY period) m),
    'top_products',(SELECT coalesce(jsonb_agg(row_to_json(s)),'[]') FROM (
      WITH credit_at AS (
        SELECT i.credit_sale_id,i.product_name,edge.sign,
          i.quantity*i.unit_price-coalesce((SELECT sum(amount) FROM credit_returns WHERE credit_sale_item_id=i.id AND created_at<edge.at),0) held,
          coalesce((SELECT sum(amount) FROM credit_payments WHERE credit_sale_id=i.credit_sale_id AND transaction_id IS NOT NULL AND created_at<edge.at),0)
            -coalesce((SELECT sum(r.refund_amount) FROM credit_returns r JOIN credit_sale_items x ON x.id=r.credit_sale_item_id
              WHERE x.credit_sale_id=i.credit_sale_id AND r.created_at<edge.at),0) paid
        FROM credit_sale_items i CROSS JOIN (VALUES(p_from,-1),(p_to,1)) edge(at,sign)
      )
      SELECT product_name,round(sum(sales.revenue),2) revenue FROM (
        SELECT i.product_name,i.quantity*i.unit_price revenue FROM transaction_items i JOIN transactions t ON t.id=i.transaction_id WHERE t.created_at>=p_from AND t.created_at<p_to
        UNION ALL SELECT product_name,sign*paid*held/nullif(sum(held) OVER(PARTITION BY credit_sale_id,sign),0) FROM credit_at
        UNION ALL SELECT i.product_name,-r.refund_amount FROM sale_returns r JOIN transaction_items i ON i.id=r.transaction_item_id WHERE r.created_at>=p_from AND r.created_at<p_to
      ) sales WHERE sales.revenue<>0 GROUP BY product_name HAVING round(sum(sales.revenue),2)<>0 ORDER BY sum(sales.revenue) DESC LIMIT 5) s));
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION get_audit_events(p_from TIMESTAMPTZ,p_to TIMESTAMPTZ,p_actor TEXT DEFAULT NULL,
  p_kind TEXT DEFAULT NULL,p_limit INT DEFAULT 25,p_offset INT DEFAULT 0)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE result JSONB;
BEGIN
  PERFORM app_require_role(true);
  IF p_from IS NULL OR p_to IS NULL OR p_from>=p_to THEN RAISE EXCEPTION 'Choose an end date on or after the start date'; END IF;
  WITH matched AS (
    SELECT * FROM (
      SELECT created_at,actor_id,CASE
        WHEN bool_or(table_name='user_profiles') THEN 'staff'
        WHEN bool_or(table_name='products' AND action='DELETE') THEN 'stock'
        WHEN bool_or(table_name='vendors' AND action='DELETE') THEN 'vendor'
        WHEN bool_or(table_name IN ('sale_returns','credit_returns')) THEN 'return'
        WHEN bool_or(table_name='customers') THEN 'customer'
        WHEN bool_or(table_name='credit_payments') THEN 'credit_payment'
        WHEN bool_or(table_name='credit_sales') THEN 'credit_sale'
        WHEN bool_or(table_name='transactions') THEN 'sale'
        WHEN bool_or(table_name IN ('approval_requests','expenses')) THEN 'expense'
        WHEN bool_or(table_name='restock_orders') THEN 'restock'
        WHEN bool_or(table_name IN ('products','stock_movements')) THEN 'stock'
        WHEN bool_or(table_name='vendors') THEN 'vendor'
        ELSE 'other' END kind
      FROM audit_trail
      WHERE created_at>=p_from AND created_at<p_to
        AND (p_actor IS NULL OR (p_actor='system' AND actor_id IS NULL) OR actor_id::TEXT=p_actor)
      GROUP BY created_at,actor_id) grouped
    WHERE p_kind IS NULL OR kind=p_kind
  ), page AS (
    SELECT * FROM matched ORDER BY created_at DESC,actor_id
    LIMIT least(greatest(p_limit,1),200) OFFSET greatest(p_offset,0)
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM matched),'events',coalesce((
    SELECT jsonb_agg(jsonb_build_object('at',p.created_at,'actor_id',p.actor_id,'actor_name',u.full_name,'kind',p.kind,
      'entries',(SELECT jsonb_agg(jsonb_build_object('id',a.id,'table',a.table_name,'action',a.action,'old',a.old_data,
          'new',CASE WHEN a.table_name='sale_returns' THEN a.new_data||jsonb_build_object('product_name',
            (SELECT i.product_name FROM transaction_items i WHERE i.id=(a.new_data->>'transaction_item_id')::UUID))
            WHEN a.table_name='credit_returns' THEN a.new_data||jsonb_build_object('product_name',
            (SELECT i.product_name FROM credit_sale_items i WHERE i.id=(a.new_data->>'credit_sale_item_id')::UUID
              OR i.credit_sale_id=(a.new_data->>'credit_sale_id')::UUID))
            ELSE a.new_data END) ORDER BY a.ctid)
        FROM audit_trail a WHERE a.created_at=p.created_at AND a.actor_id IS NOT DISTINCT FROM p.actor_id))
      ORDER BY p.created_at DESC,p.actor_id)
    FROM page p LEFT JOIN user_profiles u ON u.id=p.actor_id),'[]')) INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION list_customers(),save_customer(UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT),record_credit_sale(JSONB,UUID,DATE,TEXT,UUID),
  update_credit_sale(UUID,DATE,TEXT),record_credit_return(UUID,INT,TEXT,BOOLEAN,NUMERIC,UUID),log_credit_movement(),
  app_credit_split(UUID,NUMERIC,NUMERIC,NUMERIC) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION list_customers(),save_customer(UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT),record_credit_sale(JSONB,UUID,DATE,TEXT,UUID),
  update_credit_sale(UUID,DATE,TEXT),record_credit_return(UUID,INT,TEXT,BOOLEAN,NUMERIC,UUID) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION app_credit_split(UUID,NUMERIC,NUMERIC,NUMERIC) TO service_role;

INSERT INTO schema_migrations(version) VALUES('v5') ON CONFLICT DO NOTHING;
COMMIT;
