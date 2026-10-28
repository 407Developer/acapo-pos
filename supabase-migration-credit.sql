-- Migration: Credit sales (debtors), settlement and write-off
-- Run this in Supabase → SQL Editor AFTER the earlier migrations.

-- 1. Credit sales table
CREATE TABLE IF NOT EXISTS credit_sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL,
  cost_price NUMERIC(12,2) NOT NULL,
  total_amount NUMERIC(12,2) NOT NULL,
  amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'outstanding'
    CHECK (status IN ('outstanding', 'paid', 'written_off')),
  due_date DATE,
  notes TEXT,
  write_off_reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_credit_sales_status ON credit_sales(status);
CREATE INDEX IF NOT EXISTS idx_credit_sales_customer ON credit_sales(customer_name);

-- Safe upgrade if you already created the table without the email column
ALTER TABLE credit_sales ADD COLUMN IF NOT EXISTS customer_email TEXT;

-- 2. Row Level Security (permissive MVP policy; tighten before production)
ALTER TABLE credit_sales ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon full access" ON credit_sales;
CREATE POLICY "Allow anon full access" ON credit_sales FOR ALL USING (true) WITH CHECK (true);

-- 3. Record a credit sale: goods leave stock NOW, no money enters accounts yet.
-- Drop the old 5-arg signature so re-running does not create an ambiguous overload.
DROP FUNCTION IF EXISTS record_credit_sale(UUID, INT, TEXT, DATE, TEXT);

CREATE OR REPLACE FUNCTION record_credit_sale(
  p_product_id UUID,
  p_quantity INT,
  p_customer_name TEXT,
  p_due_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_customer_email TEXT DEFAULT NULL
) RETURNS UUID AS $$
DECLARE
  v_cost_price NUMERIC;
  v_sell_price NUMERIC;
  v_product_name TEXT;
  v_credit_id UUID;
BEGIN
  IF p_customer_name IS NULL OR TRIM(p_customer_name) = '' THEN
    RAISE EXCEPTION 'Customer name is required';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity must be greater than zero';
  END IF;

  SELECT cost_price, sell_price, name
    INTO v_cost_price, v_sell_price, v_product_name
  FROM products
  WHERE id = p_product_id AND stock_quantity >= p_quantity;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient stock or invalid product ID';
  END IF;

  -- Goods physically leave the shop immediately.
  UPDATE products SET stock_quantity = stock_quantity - p_quantity WHERE id = p_product_id;

  INSERT INTO credit_sales (
    customer_name, customer_email, product_id, product_name, quantity,
    unit_price, cost_price, total_amount, due_date, notes
  ) VALUES (
    TRIM(p_customer_name), p_customer_email, p_product_id, v_product_name, p_quantity,
    v_sell_price, v_cost_price, v_sell_price * p_quantity, p_due_date, p_notes
  ) RETURNING id INTO v_credit_id;

  RETURN v_credit_id;
END;
$$ LANGUAGE plpgsql;

-- 4. Settle a credit sale: customer has paid, so book revenue + split accounts.
CREATE OR REPLACE FUNCTION settle_credit_sale(
  p_credit_sale_id UUID,
  p_expense_percent NUMERIC DEFAULT 20.0
) RETURNS UUID AS $$
DECLARE
  cs RECORD;
  v_total_revenue NUMERIC;
  v_total_cost NUMERIC;
  v_gross_profit NUMERIC;
  v_expense_amount NUMERIC;
  v_retained_profit NUMERIC;
  v_transaction_id UUID;
BEGIN
  SELECT * INTO cs FROM credit_sales WHERE id = p_credit_sale_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credit sale not found';
  END IF;

  IF cs.status <> 'outstanding' THEN
    RAISE EXCEPTION 'Only outstanding credit sales can be settled';
  END IF;

  v_total_revenue   := cs.total_amount;
  v_total_cost      := cs.cost_price * cs.quantity;
  v_gross_profit    := v_total_revenue - v_total_cost;
  v_expense_amount  := (v_gross_profit * p_expense_percent) / 100.0;
  v_retained_profit := v_gross_profit - v_expense_amount;

  -- Book the sale as a normal transaction now that money has arrived.
  INSERT INTO transactions (customer_name)
  VALUES (CONCAT(cs.customer_name, ' (credit settled)'))
  RETURNING id INTO v_transaction_id;

  INSERT INTO transaction_items (transaction_id, product_name, quantity, unit_price)
  VALUES (v_transaction_id, cs.product_name, cs.quantity, cs.unit_price);

  -- Allocate money into the four virtual accounts.
  UPDATE accounts SET balance = balance + v_total_revenue WHERE id = 'ACC_1';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_1', 'CREDIT', v_total_revenue, CONCAT(cs.customer_name, ' - Credit Sale Settled (Gross)'));

  UPDATE accounts SET balance = balance + v_total_cost WHERE id = 'ACC_2A';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_2A', 'CREDIT', v_total_cost, CONCAT(cs.customer_name, ' - Cost Price Reorder Allocation'));

  UPDATE accounts SET balance = balance + v_retained_profit WHERE id = 'ACC_2B';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_2B', 'CREDIT', v_retained_profit, CONCAT(cs.customer_name, ' - Net Retained Profit Allocation'));

  UPDATE accounts SET balance = balance + v_expense_amount WHERE id = 'ACC_3';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_3', 'CREDIT', v_expense_amount, CONCAT(cs.customer_name, ' - Expense Reserve Allocation'));

  UPDATE credit_sales
  SET status = 'paid', amount_paid = v_total_revenue, resolved_at = NOW()
  WHERE id = p_credit_sale_id;

  RETURN v_transaction_id;
END;
$$ LANGUAGE plpgsql;

-- 5. Write off a credit sale: customer never paid. Record it as bad debt.
CREATE OR REPLACE FUNCTION write_off_credit_sale(
  p_credit_sale_id UUID,
  p_reason TEXT DEFAULT NULL
) RETURNS VOID AS $$
BEGIN
  UPDATE credit_sales
  SET status = 'written_off',
      write_off_reason = p_reason,
      resolved_at = NOW()
  WHERE id = p_credit_sale_id AND status = 'outstanding';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credit sale not found or already resolved';
  END IF;
END;
$$ LANGUAGE plpgsql;
