-- Migration: Add customer tracking and transaction history

-- 1. Create transactions table
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Create transaction_items table
CREATE TABLE IF NOT EXISTS transaction_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  quantity INT NOT NULL,
  unit_price NUMERIC(12,2) NOT NULL
);

-- 3. Enable RLS
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow anon full access" ON transactions;
DROP POLICY IF EXISTS "Allow anon full access" ON transaction_items;

CREATE POLICY "Allow anon full access" ON transactions FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow anon full access" ON transaction_items FOR ALL USING (true) WITH CHECK (true);

-- 4. Update process_checkout to accept customer name and track items
CREATE OR REPLACE FUNCTION process_checkout(
  p_product_id UUID,
  p_quantity INT,
  p_customer_name TEXT,
  p_expense_percent NUMERIC DEFAULT 20.0
) RETURNS VOID AS $$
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

  -- Create transaction record
  INSERT INTO transactions (customer_name) VALUES (TRIM(p_customer_name)) RETURNING id INTO v_transaction_id;

  -- Record item purchased
  INSERT INTO transaction_items (transaction_id, product_name, quantity, unit_price)
  VALUES (v_transaction_id, v_product_name, p_quantity, v_sell_price);

  -- Deduct Stock
  UPDATE products SET stock_quantity = stock_quantity - p_quantity WHERE id = p_product_id;

  -- Deposit into ACC_1 (Operating Vault)
  UPDATE accounts SET balance = balance + v_total_revenue WHERE id = 'ACC_1';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_1', 'CREDIT', v_total_revenue, CONCAT(p_customer_name, ' - POS Sale Gross Payment'));

  -- Deposit into ACC_2A (Stock Capital)
  UPDATE accounts SET balance = balance + v_total_cost WHERE id = 'ACC_2A';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_2A', 'CREDIT', v_total_cost, CONCAT(p_customer_name, ' - Cost Price Reorder Allocation'));

  -- Deposit into ACC_2B (Retained Profit)
  UPDATE accounts SET balance = balance + v_retained_profit WHERE id = 'ACC_2B';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_2B', 'CREDIT', v_retained_profit, CONCAT(p_customer_name, ' - Net Retained Profit Allocation'));

  -- Deposit into ACC_3 (Expense Reserve)
  UPDATE accounts SET balance = balance + v_expense_amount WHERE id = 'ACC_3';
  INSERT INTO ledger_entries (account_id, type, amount, description)
  VALUES ('ACC_3', 'CREDIT', v_expense_amount, CONCAT(p_customer_name, ' - Expense Reserve Allocation'));
END;
$$ LANGUAGE plpgsql;
