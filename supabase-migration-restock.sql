-- Migration: Vendors, restocking, stock movement ledger
-- Run AFTER supabase-migration.sql and supabase-migration-credit.sql.

-- 1. Vendors (with bank details for Paystack transfers)
CREATE TABLE IF NOT EXISTS vendors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  bank_name TEXT,
  bank_code TEXT,
  account_number TEXT,
  account_name TEXT,
  recipient_code TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Restock orders
CREATE TABLE IF NOT EXISTS restock_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID REFERENCES vendors(id) ON DELETE SET NULL,
  vendor_name TEXT,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  unit_cost NUMERIC(12,2) NOT NULL,
  total_amount NUMERIC(12,2) NOT NULL,
  old_cost_price NUMERIC(12,2),
  new_cost_price NUMERIC(12,2),
  old_sell_price NUMERIC(12,2),
  new_sell_price NUMERIC(12,2),
  paid_from TEXT DEFAULT 'ACC_2A',
  borrowed_from_acc2b NUMERIC(12,2) DEFAULT 0,
  payment_status TEXT DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid', 'manual', 'failed')),
  paystack_reference TEXT,
  note TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Stock movement ledger (every unit in / out)
CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  movement_type TEXT NOT NULL
    CHECK (movement_type IN ('sale', 'credit_sale', 'restock', 'adjustment', 'return')),
  quantity_change INT NOT NULL,
  unit_cost NUMERIC(12,2),
  unit_price NUMERIC(12,2),
  reference_id UUID,
  note TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_type ON stock_movements(movement_type);
CREATE INDEX IF NOT EXISTS idx_restock_orders_created ON restock_orders(created_at);

-- 4. Link sale items to products so movements can be attributed
ALTER TABLE transaction_items ADD COLUMN IF NOT EXISTS product_id UUID REFERENCES products(id) ON DELETE SET NULL;

-- 5. RLS (permissive MVP policies; tighten before production)
ALTER TABLE vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE restock_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow anon full access" ON vendors;
DROP POLICY IF EXISTS "Allow anon full access" ON restock_orders;
DROP POLICY IF EXISTS "Allow anon full access" ON stock_movements;

CREATE POLICY "Allow anon full access" ON vendors FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow anon full access" ON restock_orders FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow anon full access" ON stock_movements FOR ALL USING (true) WITH CHECK (true);

-- 6. Rewrite process_checkout so sale items carry product_id (movement trigger uses it)
-- Drop first because the return type changes from VOID to UUID.
DROP FUNCTION IF EXISTS process_checkout(UUID, INT, TEXT, NUMERIC);

CREATE OR REPLACE FUNCTION process_checkout(
  p_product_id UUID,
  p_quantity INT,
  p_customer_name TEXT,
  p_expense_percent NUMERIC DEFAULT 20.0
) RETURNS UUID AS $$
DECLARE
  v_cost_price NUMERIC;
  v_sell_price NUMERIC;
  v_total_revenue NUMERIC;
  v_total_cost NUMERIC;
  v_gross_profit NUMERIC;
  v_expense_amount NUMERIC;
  v_retained_profit NUMERIC;
  v_product_name TEXT;
  v_transaction_id UUID;
BEGIN
  IF p_customer_name IS NULL OR TRIM(p_customer_name) = '' THEN
    RAISE EXCEPTION 'Customer name is required';
  END IF;

  SELECT cost_price, sell_price, name INTO v_cost_price, v_sell_price, v_product_name
  FROM products WHERE id = p_product_id AND stock_quantity >= p_quantity;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient stock or invalid product ID';
  END IF;

  v_total_revenue   := v_sell_price * p_quantity;
  v_total_cost      := v_cost_price * p_quantity;
  v_gross_profit    := v_total_revenue - v_total_cost;
  v_expense_amount  := (v_gross_profit * p_expense_percent) / 100.0;
  v_retained_profit := v_gross_profit - v_expense_amount;

  INSERT INTO transactions (customer_name) VALUES (TRIM(p_customer_name)) RETURNING id INTO v_transaction_id;

  INSERT INTO transaction_items (transaction_id, product_id, product_name, quantity, unit_price)
  VALUES (v_transaction_id, p_product_id, v_product_name, p_quantity, v_sell_price);

  UPDATE products SET stock_quantity = stock_quantity - p_quantity WHERE id = p_product_id;

  UPDATE accounts SET balance = balance + v_total_revenue WHERE id = 'ACC_1';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_1', 'CREDIT', v_total_revenue, CONCAT(p_customer_name, ' - POS Sale Gross Payment'));

  UPDATE accounts SET balance = balance + v_total_cost WHERE id = 'ACC_2A';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_2A', 'CREDIT', v_total_cost, CONCAT(p_customer_name, ' - Cost Price Reorder Allocation'));

  UPDATE accounts SET balance = balance + v_retained_profit WHERE id = 'ACC_2B';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_2B', 'CREDIT', v_retained_profit, CONCAT(p_customer_name, ' - Net Retained Profit Allocation'));

  UPDATE accounts SET balance = balance + v_expense_amount WHERE id = 'ACC_3';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_3', 'CREDIT', v_expense_amount, CONCAT(p_customer_name, ' - Expense Reserve Allocation'));

  RETURN v_transaction_id;
END;
$$ LANGUAGE plpgsql;

-- 7. Triggers: log sales and credit sales into stock_movements
CREATE OR REPLACE FUNCTION log_sale_movement() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.product_id IS NOT NULL THEN
    INSERT INTO stock_movements (
      product_id, product_name, movement_type, quantity_change, unit_price, reference_id
    ) VALUES (
      NEW.product_id, NEW.product_name, 'sale', -NEW.quantity, NEW.unit_price, NEW.transaction_id
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_log_sale_movement ON transaction_items;
CREATE TRIGGER trg_log_sale_movement
AFTER INSERT ON transaction_items
FOR EACH ROW EXECUTE FUNCTION log_sale_movement();

CREATE OR REPLACE FUNCTION log_credit_movement() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.product_id IS NOT NULL THEN
    INSERT INTO stock_movements (
      product_id, product_name, movement_type, quantity_change, unit_cost, unit_price, reference_id
    ) VALUES (
      NEW.product_id, NEW.product_name, 'credit_sale', -NEW.quantity, NEW.cost_price, NEW.unit_price, NEW.id
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF to_regclass('public.credit_sales') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_log_credit_movement ON credit_sales';
    EXECUTE 'CREATE TRIGGER trg_log_credit_movement AFTER INSERT ON credit_sales FOR EACH ROW EXECUTE FUNCTION log_credit_movement()';
  END IF;
END;
$$;

-- 8. Record a restock: stock in, cost price = exact new unit price,
--    optional new sell price, money out of ACC_2A (fallback to ACC_2B).
CREATE OR REPLACE FUNCTION record_restock(
  p_vendor_id UUID,
  p_product_id UUID,
  p_quantity INT,
  p_total_amount NUMERIC,
  p_new_sell_price NUMERIC DEFAULT NULL,
  p_note TEXT DEFAULT NULL,
  p_payment_ref TEXT DEFAULT NULL
) RETURNS UUID AS $$
DECLARE
  v_product RECORD;
  v_unit_cost NUMERIC;
  v_new_sell NUMERIC;
  v_acc2a NUMERIC;
  v_from2a NUMERIC;
  v_acc2b_used NUMERIC := 0;
  v_vendor_name TEXT;
  v_restock_id UUID;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity must be greater than zero';
  END IF;
  IF p_total_amount IS NULL OR p_total_amount <= 0 THEN
    RAISE EXCEPTION 'Total amount must be greater than zero';
  END IF;

  SELECT * INTO v_product FROM products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid product ID';
  END IF;

  IF p_vendor_id IS NOT NULL THEN
    SELECT name INTO v_vendor_name FROM vendors WHERE id = p_vendor_id;
  END IF;

  v_unit_cost := ROUND(p_total_amount / p_quantity, 2);
  v_new_sell  := COALESCE(p_new_sell_price, v_product.sell_price);

  SELECT balance INTO v_acc2a FROM accounts WHERE id = 'ACC_2A' FOR UPDATE;

  IF v_acc2a >= p_total_amount THEN
    v_from2a := p_total_amount;
  ELSE
    v_from2a := GREATEST(v_acc2a, 0);
    v_acc2b_used := p_total_amount - v_from2a;
  END IF;

  UPDATE accounts SET balance = balance - v_from2a WHERE id = 'ACC_2A';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_2A', 'DEBIT', v_from2a, CONCAT(COALESCE(v_vendor_name, 'Vendor'), ' - Restock ', v_product.name));

  IF v_acc2b_used > 0 THEN
    UPDATE accounts SET balance = balance - v_acc2b_used WHERE id = 'ACC_2B';
    INSERT INTO ledger_entries (account_id, type, amount, description)
    VALUES ('ACC_2B', 'DEBIT', v_acc2b_used, CONCAT('Restock shortfall borrowed for ', v_product.name));
  END IF;

  UPDATE products
  SET stock_quantity = stock_quantity + p_quantity,
      cost_price = v_unit_cost,
      sell_price = v_new_sell
  WHERE id = p_product_id;

  INSERT INTO restock_orders (
    vendor_id, vendor_name, product_id, product_name, quantity, unit_cost, total_amount,
    old_cost_price, new_cost_price, old_sell_price, new_sell_price,
    paid_from, borrowed_from_acc2b, payment_status, paystack_reference, note
  ) VALUES (
    p_vendor_id, v_vendor_name, p_product_id, v_product.name, p_quantity, v_unit_cost, p_total_amount,
    v_product.cost_price, v_unit_cost, v_product.sell_price, v_new_sell,
    'ACC_2A', v_acc2b_used,
    CASE WHEN p_payment_ref IS NOT NULL THEN 'paid' ELSE 'pending' END,
    p_payment_ref, p_note
  ) RETURNING id INTO v_restock_id;

  INSERT INTO stock_movements (
    product_id, product_name, movement_type, quantity_change, unit_cost, unit_price, reference_id, note
  ) VALUES (
    p_product_id, v_product.name, 'restock', p_quantity, v_unit_cost, v_new_sell, v_restock_id, p_note
  );

  RETURN v_restock_id;
END;
$$ LANGUAGE plpgsql;
