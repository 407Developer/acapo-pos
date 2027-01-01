import { describe, expect, it } from 'vitest';
import {
  actAsServer,
  admin,
  cashier,
  creditSale,
  currentMigrations,
  db,
  fails,
  product,
  rerunCurrentMigrations,
  scalar,
  setupDatabase,
} from './helpers/database';

async function checkout(id: string, qty = 1, key: string | null = null) {
  return scalar('SELECT process_checkout_cart($1::jsonb,$2,$3::uuid)', [
    JSON.stringify([{ product_id: id, quantity: qty }]),
    'Ada',
    key,
  ]);
}
setupDatabase();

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
    await rerunCurrentMigrations();
    expect(await scalar('SELECT count(*)::int FROM schema_migrations')).toBe(
      currentMigrations.length,
    );
  });
  it('records a sale made without internet on the day it was made, with the receipt number the customer got', async () => {
    const stock = await product(10, 20, 40);
    const key = '00000000-0000-4000-8000-000000000031';
    const send = `SELECT process_checkout_cart(p_items=>'[{"product_id":"${stock}","quantity":2,"unit_price":40}]',
      p_customer_name=>'Ada',p_checkout_key=>'${key}',p_sold_at=>now()-interval '2 days')`;
    expect(await scalar(send)).toBe(key);
    expect(await scalar(send)).toBe(key);
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [stock]),
    ).toBe(8);
    expect(
      await scalar(
        "SELECT created_at=now()-interval '2 days' FROM transactions WHERE id=$1",
        [key],
      ),
    ).toBe(true);
  });
  it('refuses a cart when the price of any product has changed', async () => {
    const cheaper = await product(10, 20, 40);
    const dearer = await product(10, 20, 100.1);
    const send = (first: number, second: number) =>
      `SELECT process_checkout_cart(p_items=>'[{"product_id":"${cheaper}","quantity":1,"unit_price":${first}},
        {"product_id":"${dearer}","quantity":3,"unit_price":${second}}]',p_customer_name=>'Ada') IS NOT NULL`;
    await fails(
      send(70, 90.1),
      [],
      /The price of .+ was ₦(70\.00|90\.10), and it is now ₦(40\.00|100\.10)/,
    );
    expect(await scalar(send(40, 100.1))).toBe(true);
  });
  it('does not date a sale in the future or more than 30 days back', async () => {
    const stock = await product();
    const daysAgo = async (soldAt: string) => {
      const id = await scalar(
        `SELECT process_checkout_cart(p_items=>'[{"product_id":"${stock}","quantity":1}]',p_customer_name=>'Ada',p_sold_at=>${soldAt})`,
      );
      return scalar(
        'SELECT extract(day FROM now()-created_at)::int FROM transactions WHERE id=$1',
        [id],
      );
    };
    expect(await daysAgo("now()+interval '2 days'")).toBe(0);
    expect(await daysAgo("now()-interval '1 year'")).toBe(30);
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
    const credit = await creditSale([[id, 3]]);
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
    const credit = await creditSale([[id, 1]]);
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
    await actAsServer();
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
    await db.exec("UPDATE accounts SET balance=30000 WHERE id='ACC_1'");
    const request = await scalar(
      "SELECT record_expense_entry('Fuel','Generator',12000)",
    );
    expect(
      Number(await scalar("SELECT balance FROM accounts WHERE id='ACC_3'")),
    ).toBe(10000);
    await actAsServer();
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
