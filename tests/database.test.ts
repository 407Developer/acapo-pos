import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import {
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  describe,
  it,
  expect,
} from 'vitest';
const admin = '00000000-0000-4000-8000-000000000001';
const cashier = '00000000-0000-4000-8000-000000000002';
let db: PGlite;
async function scalar<T = string>(sql: string, params: unknown[] = []) {
  const r = await db.query<Record<string, T>>(sql, params);
  return Object.values(r.rows[0])[0];
}
async function fails(sql: string, params: unknown[] = [], pattern?: RegExp) {
  await db.exec('SAVEPOINT expected_failure');
  try {
    await expect(db.query(sql, params)).rejects.toThrow(pattern);
  } finally {
    await db.exec(
      'ROLLBACK TO SAVEPOINT expected_failure; RELEASE SAVEPOINT expected_failure',
    );
  }
}
async function product(stock = 10, cost = 60, sell = 100) {
  return scalar(
    "INSERT INTO products(name,sku,cost_price,sell_price,stock_quantity) VALUES('Rice',gen_random_uuid()::text,$1,$2,$3) RETURNING id",
    [cost, sell, stock],
  );
}
async function checkout(id: string, qty = 1, key: string | null = null) {
  return scalar('SELECT process_checkout_cart($1::jsonb,$2,$3::uuid)', [
    JSON.stringify([{ product_id: id, quantity: qty }]),
    'Ada',
    key,
  ]);
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id UUID PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role') $$;
    GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
    INSERT INTO auth.users VALUES('${admin}'),('${cashier}');`);
  for (const name of ['base', '', 'auth', 'credit', 'restock']) {
    await db.exec(
      readFileSync(`supabase-migration${name ? '-' + name : ''}.sql`, 'utf8'),
    );
  }
  await db.exec(`INSERT INTO user_profiles(id,full_name,role,pin_hash) VALUES('${admin}','Admin','admin','redacted'),('${cashier}','Cashier','cashier','redacted');
    UPDATE accounts SET balance=10000;
    INSERT INTO products(id,name,sku,cost_price,sell_price,stock_quantity) VALUES('00000000-0000-4000-8000-000000000010','Legacy','legacy',30,50,5);
    INSERT INTO transactions(id,customer_name) VALUES('00000000-0000-4000-8000-000000000020','Legacy buyer');
    INSERT INTO transaction_items(transaction_id,product_name,quantity,unit_price) VALUES('00000000-0000-4000-8000-000000000020','Legacy',2,50);
    INSERT INTO restock_orders(product_name,quantity,unit_cost,total_amount,borrowed_from_acc2b) VALUES('Legacy',2,30,60,10);`);
  await db.exec(readFileSync('supabase-migration-v2.sql', 'utf8'));
});
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(
    `BEGIN; SET LOCAL "request.jwt.claim.sub"='${admin}'; SET LOCAL "request.jwt.claim.role"='authenticated';`,
  );
});
afterEach(async () => {
  await db.exec('ROLLBACK');
});

describe('v2 migration and accounting', () => {
  it('backfills snapshots and identities, flags estimates, preserves already debited restocks', async () => {
    const row = (
      await db.query<{
        product_id: string;
        cost_price: string;
        cost_estimated: boolean;
      }>("SELECT * FROM transaction_items WHERE product_name='Legacy'")
    ).rows[0];
    expect(row.product_id).toBe('00000000-0000-4000-8000-000000000010');
    expect(Number(row.cost_price)).toBe(30);
    expect(row.cost_estimated).toBe(true);
    expect(await scalar('SELECT funds_debited FROM restock_orders')).toBe(true);
    expect(
      Number(await scalar('SELECT debit_primary FROM restock_orders')),
    ).toBe(50);
    await db.exec(
      readFileSync('supabase-migration-v2.sql', 'utf8')
        .replace(/^BEGIN;$/m, '')
        .replace(/^COMMIT;$/m, ''),
    );
    expect(await scalar('SELECT count(*)::int FROM schema_migrations')).toBe(1);
  });
  it('checks out multiple products atomically, aggregates duplicate lines, and retries idempotently', async () => {
    const a = await product(),
      b = await product(10, 20, 40);
    const key = '00000000-0000-4000-8000-000000000030';
    const items = [
      { product_id: a, quantity: 1 },
      { product_id: a, quantity: 2 },
      { product_id: b, quantity: 2 },
    ];
    const tx = await scalar('SELECT process_checkout_cart($1,$2,$3)', [
      JSON.stringify(items),
      'Ada',
      key,
    ]);
    expect(
      await scalar(
        'SELECT count(*)::int FROM transaction_items WHERE transaction_id=$1',
        [tx],
      ),
    ).toBe(2);
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [a]),
    ).toBe(7);
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_1'")),
    ).toBe(10380);
    expect(
      await scalar('SELECT process_checkout_cart($1,$2,$3)', [
        JSON.stringify(items),
        'Ada',
        key,
      ]),
    ).toBe(tx);
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [a]),
    ).toBe(7);
  });
  it('rejects invalid carts, insufficient stock, and rolls back all items', async () => {
    const a = await product(1),
      b = await product(0);
    for (const qty of [0, -1, 1.5, null])
      await fails('SELECT process_checkout_cart($1,$2)', [
        JSON.stringify([{ product_id: a, quantity: qty }]),
        'Ada',
      ]);
    await fails(
      'SELECT process_checkout_cart($1,$2)',
      [
        JSON.stringify([
          { product_id: a, quantity: 1 },
          { product_id: b, quantity: 1 },
        ]),
        'Ada',
      ],
      /Insufficient stock/,
    );
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [a]),
    ).toBe(1);
  });
  it('uses immutable cost snapshots after a price change', async () => {
    const id = await product();
    const tx = await checkout(id, 2);
    await db.query('UPDATE products SET cost_price=90 WHERE id=$1', [id]);
    expect(
      Number(
        await scalar('SELECT cost_received FROM transactions WHERE id=$1', [
          tx,
        ]),
      ),
    ).toBe(120);
    const report = await scalar<{ gross_profit: number }>(
      'SELECT get_report_summary()',
    );
    expect(report.gross_profit).toBe(120); // 40 legacy + 80 this sale
  });
  it('allocates partial credit in exact kobo, deduplicates webhooks, and moves stock only on issue', async () => {
    const id = await product(10, 33.33, 100);
    const credit = await scalar('SELECT record_credit_sale($1,3,$2)', [
      id,
      'Ada',
    ]);
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [id]),
    ).toBe(7);
    for (const [amount, ref] of [
      [100, 'one'],
      [100, 'two'],
      [100, 'three'],
    ]) {
      await db.query('SELECT record_credit_payment($1,$2,$3)', [
        credit,
        amount,
        ref,
      ]);
      await db.query('SELECT record_credit_payment($1,$2,$3)', [
        credit,
        amount,
        ref,
      ]);
    }
    expect(
      await scalar('SELECT status FROM credit_sales WHERE id=$1', [credit]),
    ).toBe('paid');
    expect(
      Number(
        await scalar(
          'SELECT sum(cost_amount) FROM credit_payments WHERE credit_sale_id=$1',
          [credit],
        ),
      ),
    ).toBe(99.99);
    expect(
      await scalar(
        'SELECT count(*)::int FROM credit_payments WHERE credit_sale_id=$1',
        [credit],
      ),
    ).toBe(3);
    expect(
      await scalar(
        'SELECT count(*)::int FROM stock_movements WHERE product_id=$1',
        [id],
      ),
    ).toBe(1);
    await fails('SELECT record_credit_payment($1,1,$2)', [credit, 'four']);
  });
  it('rejects overpayment and writes off only the remaining debt', async () => {
    const id = await product();
    const credit = await scalar('SELECT record_credit_sale($1,1,$2)', [
      id,
      'Ada',
    ]);
    await fails('SELECT record_credit_payment($1,101)', [credit]);
    await db.query("SELECT record_credit_payment($1,40,'part')", [credit]);
    await db.query("SELECT write_off_credit_sale($1,'Uncollectible')", [
      credit,
    ]);
    const report = await scalar<{ bad_debt: number; credit_collected: number }>(
      'SELECT get_report_summary()',
    );
    expect(report.bad_debt).toBe(60);
    expect(report.credit_collected).toBe(40);
  });
  it('receives stock without debiting funds, pays once, and rejects unfunded payments', async () => {
    const id = await product();
    const order = await scalar('SELECT record_restock(NULL,$1,2,150,100)', [
      id,
    ]);
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_2A'")),
    ).toBe(10000);
    await db.query('SELECT pay_restock($1)', [order]);
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_2A'")),
    ).toBe(9850);
    await fails('SELECT pay_restock($1)', [order]);
    const other = await scalar(
      'SELECT record_restock(NULL,$1,1000,75000,100)',
      [id],
    );
    await fails('SELECT pay_restock($1)', [other], /Insufficient funds/);
    expect(
      Number(await scalar('SELECT min(balance) FROM accounts')),
    ).toBeGreaterThanOrEqual(0);
  });
  it('reserves payout funds and releases failures exactly once', async () => {
    const id = await product();
    const order = await scalar('SELECT record_restock(NULL,$1,2,150,100)', [
      id,
    ]);
    await db.exec('SET LOCAL "request.jwt.claim.role"=\'service_role\'');
    const ref = await scalar('SELECT pay_restock($1,false)', [order]);
    await db.query("SELECT reconcile_payout($1,'failed',150)", [ref]);
    await db.query("SELECT reconcile_payout($1,'failed',150)", [ref]);
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_2A'")),
    ).toBe(10000);
    await fails(
      "SELECT reconcile_payout($1,'success',150)",
      [ref],
      /reservation released/,
    );
  });
  it('returns stock, reverses original allocations, and rejects excess returns', async () => {
    const id = await product();
    const tx = await checkout(id, 2);
    const item = await scalar(
      'SELECT id FROM transaction_items WHERE transaction_id=$1',
      [tx],
    );
    await db.query("SELECT record_sale_return($1,1,'Unopened',true)", [item]);
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [id]),
    ).toBe(9);
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_1'")),
    ).toBe(10100);
    await fails(
      "SELECT record_sale_return($1,2,'Too many')",
      [item],
      /exceeds/,
    );
    await db.query("SELECT record_sale_return($1,1,'Damaged',false)", [item]);
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [id]),
    ).toBe(9);
  });
  it('rejects refunds when allocations have already been spent', async () => {
    const id = await product();
    const tx = await checkout(id);
    const item = await scalar(
      'SELECT id FROM transaction_items WHERE transaction_id=$1',
      [tx],
    );
    await db.exec("UPDATE accounts SET balance=0 WHERE id='ACC_2A'");
    await fails(
      "SELECT record_sale_return($1,1,'Refund')",
      [item],
      /Insufficient funds/,
    );
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [id]),
    ).toBe(9);
  });
  it('logs stock adjustments and rejects negative stock', async () => {
    const id = await product(3);
    await db.query("SELECT adjust_stock($1,-2,'Damaged')", [id]);
    await fails("SELECT adjust_stock($1,-2,'Damaged')", [id]);
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [id]),
    ).toBe(1);
    expect(
      Number(
        await scalar(
          "SELECT count(*) FROM audit_trail WHERE table_name='stock_movements'",
        ),
      ),
    ).toBeGreaterThan(0);
  });
  it('requires server approval, prevents cashiers changing money/roles, hides PINs and audit writes', async () => {
    await db.exec(
      `SET LOCAL "request.jwt.claim.sub"='${cashier}'; SET LOCAL ROLE authenticated;`,
    );
    await fails(
      "UPDATE accounts SET balance=999999 WHERE id='ACC_1'",
      [],
      /permission denied/,
    );
    await fails(
      "UPDATE user_profiles SET role='admin' WHERE id=$1",
      [cashier],
      /permission denied/,
    );
    await fails('SELECT pin_hash FROM user_profiles', [], /permission denied/);
    await fails(
      "INSERT INTO audit_trail(action,table_name) VALUES('FAKE','products')",
      [],
      /permission denied/,
    );
    await fails(
      'SELECT adjust_stock($1,1,$2)',
      ['00000000-0000-4000-8000-000000000010', 'test'],
      /Not authorized/,
    );
    await fails(
      'SELECT resolve_approval(gen_random_uuid(),$1,true)',
      [cashier],
      /permission denied/,
    );
    await db.exec('RESET ROLE');
  });
  it('submits expenses with no debit, approves once with fallback, and records the expense', async () => {
    const request = await scalar(
      "SELECT record_expense_entry('Fuel','Generator',12000)",
    );
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_3'")),
    ).toBe(10000);
    await db.exec('SET LOCAL "request.jwt.claim.role"=\'service_role\'');
    await db.query('SELECT resolve_approval($1,$2,true,false)', [
      request,
      admin,
    ]);
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_3'")),
    ).toBe(0);
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_2B'")),
    ).toBe(8000);
    expect(await scalar('SELECT is_loan_from_acc2b FROM expenses')).toBe(true);
    await fails('SELECT resolve_approval($1,$2,true,false)', [request, admin]);
  });
  it('preserves exact kobo allocations across a full multi-item refund', async () => {
    const a = await product(5, 0.01, 0.04),
      b = await product(5, 0.01, 0.04);
    const tx = await scalar('SELECT process_checkout_cart($1,$2)', [
      JSON.stringify([
        { product_id: a, quantity: 1 },
        { product_id: b, quantity: 1 },
      ]),
      'Tiny sale',
    ]);
    const items = await db.query<{ id: string }>(
      'SELECT id FROM transaction_items WHERE transaction_id=$1',
      [tx],
    );
    for (const item of items.rows)
      await db.query("SELECT record_sale_return($1,1,'Refund')", [item.id]);
    const balances = await db.query<{ balance: string }>(
      'SELECT balance FROM accounts',
    );
    expect(balances.rows.every((row) => Number(row.balance) === 10000)).toBe(
      true,
    );
  });
  it('enforces account constraints and prevents anonymous financial calls', async () => {
    await fails(
      "UPDATE accounts SET balance=-1 WHERE id='ACC_2B'",
      [],
      /accounts_nonnegative/,
    );
    await db.exec('SET LOCAL ROLE anon');
    await fails(
      "SELECT process_checkout_cart('[]','Anonymous')",
      [],
      /permission denied/,
    );
    await fails('SELECT * FROM audit_trail', [], /permission denied/);
    await db.exec('RESET ROLE');
  });
  it('redacts sensitive fields from audit payloads', async () => {
    await db.query(
      "INSERT INTO approval_requests(requested_by,type,amount,source_account,account_number,description) VALUES($1,'expense',10,'ACC_3','1234567890','Test')",
      [admin],
    );
    const data = await scalar<Record<string, unknown>>(
      "SELECT new_data FROM audit_trail WHERE table_name='approval_requests' ORDER BY created_at DESC LIMIT 1",
    );
    expect(data).not.toHaveProperty('account_number');
    await db.query(
      "UPDATE user_profiles SET pin_hash='private-hash' WHERE id=$1",
      [admin],
    );
    const profile = await scalar<Record<string, unknown>>(
      "SELECT new_data FROM audit_trail WHERE table_name='user_profiles' LIMIT 1",
    );
    expect(profile).not.toHaveProperty('pin_hash');
  });
});
