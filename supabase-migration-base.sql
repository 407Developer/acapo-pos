-- Fresh installations only. Existing installations already have these four tables.
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE, cost_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  sell_price NUMERIC(12,2) NOT NULL DEFAULT 0, stock_quantity INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, balance NUMERIC(14,2) NOT NULL DEFAULT 0
);
INSERT INTO accounts(id, name) VALUES
  ('ACC_1', 'Operating Vault'), ('ACC_2A', 'Stock Capital'),
  ('ACC_2B', 'Retained Profit'), ('ACC_3', 'Expense Reserve') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id TEXT REFERENCES accounts(id),
  type TEXT NOT NULL CHECK(type IN ('CREDIT','DEBIT')), amount NUMERIC(14,2) NOT NULL,
  description TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), category TEXT NOT NULL,
  description TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL,
  is_loan_from_acc2b BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
