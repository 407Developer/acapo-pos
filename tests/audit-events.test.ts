import { expect, it } from 'vitest';
import {
  auditCsv,
  entryLines,
  eventNote,
  eventTitle,
  type AuditEvent,
} from '@/lib/audit';
import {
  actAs,
  admin,
  cashier,
  creditSale,
  customer,
  db,
  fails,
  manager,
  product,
  scalar,
  setupDatabase,
} from './helpers/database';

setupDatabase();

async function events(actor: string | null = null, kind: string | null = null) {
  return scalar<{ total: number; events: AuditEvent[] }>(
    "SELECT get_audit_events(now()-interval '1 day',now()+interval '1 day',$1,$2)",
    [actor, kind],
  );
}

async function nextAction() {
  await db.exec(
    "UPDATE audit_trail SET created_at=created_at-interval '1 minute'",
  );
}

async function latest() {
  const [event] = (await events()).events;
  await nextAction();
  return event;
}

it('shows one plain sentence for each thing staff did', async () => {
  await nextAction();
  const rice = await product();
  expect(eventTitle(await latest())).toBe('Added product Rice');

  await scalar('SELECT process_checkout_cart($1,$2,$3)', [
    JSON.stringify([{ product_id: rice, quantity: 2 }]),
    'Bola',
    '00000000-0000-4000-8000-0000000000aa',
  ]);
  const sale = await latest();
  expect(eventTitle(sale)).toBe('Sold 2 × Rice to Bola for ₦200.00');
  expect(sale.entries.length).toBeGreaterThan(8);

  const item = await scalar(
    "SELECT id FROM transaction_items WHERE product_name='Rice'",
  );
  await db.query("SELECT record_sale_return($1,1,'Torn bag',true)", [item]);
  const refund = await latest();
  expect(eventTitle(refund)).toBe(
    'Recorded a return of 1 × Rice, ₦100.00 to refund',
  );
  expect(eventNote(refund)).toBe('Torn bag');

  const ada = await customer();
  expect(eventTitle(await latest())).toBe('Added customer Ada');

  const beans = await product();
  await db.query("UPDATE products SET name='Beans' WHERE id=$1", [beans]);
  await nextAction();
  const debt = await creditSale(
    [
      [rice, 2],
      [beans, 1],
    ],
    ada,
  );
  const given = eventTitle(await latest());
  expect(given).toMatch(/^Gave .+, .+ to Ada on credit for ₦300\.00$/);
  expect(given).toContain('2 × Rice');
  expect(given).toContain('1 × Beans');

  const lent = await scalar(
    "SELECT id FROM credit_sale_items WHERE credit_sale_id=$1 AND product_name='Beans'",
    [debt],
  );
  await db.query("SELECT record_credit_return($1,1,'Weevils')", [lent]);
  const returned = await latest();
  expect(eventTitle(returned)).toBe('Ada returned 1 × Beans bought on credit');
  expect(eventNote(returned)).toBe('Weevils');
  await db.query("SELECT record_credit_payment($1,50,'part-1')", [debt]);
  expect(eventTitle(await latest())).toBe(
    'Received ₦50.00 from Ada for goods on credit',
  );
  await db.query("SELECT write_off_credit_sale($1,'Moved away')", [debt]);
  const writeOff = await latest();
  expect(eventTitle(writeOff)).toBe('Wrote off ₦150.00 owed by Ada');
  expect(eventNote(writeOff)).toBe('Moved away');
  await db.query("SELECT update_credit_sale($1,NULL,'Called twice')", [debt]);
  const correction = await latest();
  expect(eventTitle(correction)).toBe('Changed Ada’s credit sale');
  expect(eventNote(correction)).toBeNull();

  await db.query("SELECT adjust_stock($1,-3,'Rats')", [rice]);
  const adjustment = await latest();
  expect(eventTitle(adjustment)).toBe('Removed 3 × Rice from stock');
  expect(eventNote(adjustment)).toBe('Rats');

  await db.query("SELECT record_expense_entry('Fuel','Generator',70)");
  expect(eventTitle(await latest())).toContain('₦70.00: ');

  await db.query("UPDATE user_profiles SET role='manager' WHERE id=$1", [
    cashier,
  ]);
  expect(eventTitle(await latest())).toBe(
    'Changed Cashier from cashier to manager',
  );
});

it('names a deleted product or vendor, not the old records it leaves behind', async () => {
  await nextAction();
  const rice = await product();
  const mill = await scalar(
    "INSERT INTO vendors(name) VALUES('Mill') RETURNING id",
  );
  await db.query('SELECT record_restock($1,$2,2,120)', [mill, rice]);
  await nextAction();

  await db.query('DELETE FROM vendors WHERE id=$1', [mill]);
  const vendor = await latest();
  expect(vendor.kind).toBe('vendor');
  expect(eventTitle(vendor)).toBe('Deleted vendor Mill');

  await db.query('DELETE FROM products WHERE id=$1', [rice]);
  const deleted = await latest();
  expect(deleted.kind).toBe('stock');
  expect(eventTitle(deleted)).toBe('Deleted product Rice');
});

it('shows changed values as before and after, without the PIN', async () => {
  await nextAction();
  const rice = await product();
  await nextAction();
  await db.query('UPDATE products SET sell_price=120 WHERE id=$1', [rice]);
  const price = await latest();
  expect(entryLines(price.entries[0])).toEqual([
    'Sell price: ₦100.00 → ₦120.00',
  ]);
  await db.query("UPDATE user_profiles SET pin_hash='new-pin' WHERE id=$1", [
    cashier,
  ]);
  const pin = await latest();
  expect(entryLines(pin.entries[0])[0]).toContain('No visible change');
  expect(JSON.stringify(pin)).not.toContain('new-pin');
});

it('filters by staff and activity, and counts every match', async () => {
  await db.exec('DELETE FROM audit_trail');
  const rice = await product();
  const ada = await customer();
  await db.exec("DELETE FROM audit_trail WHERE table_name='customers'");
  await nextAction();
  await actAs(manager);
  await creditSale([[rice, 1]], ada);
  await nextAction();
  await actAs(admin);
  await db.query("SELECT adjust_stock($1,1,'Found one')", [rice]);

  expect((await events()).total).toBe(3);
  const byManager = await events(manager);
  expect(byManager.total).toBe(1);
  expect(byManager.events[0].actor_name).toBe('Manager');
  expect((await events(null, 'stock')).total).toBe(2);
  expect((await events(manager, 'stock')).total).toBe(0);
  expect((await events('system')).total).toBe(0);
  const second = await scalar<{ total: number; events: AuditEvent[] }>(
    "SELECT get_audit_events(now()-interval '1 day',now()+interval '1 day',NULL,NULL,1,1)",
  );
  expect(second.total).toBe(3);
  expect(second.events.map((e) => e.kind)).toEqual(['credit_sale']);
});

it('keeps the audit trail away from cashiers', async () => {
  await product();
  await actAs(cashier);
  await fails(
    'SELECT get_audit_events(now(),now()+$1::interval)',
    ['1 day'],
    /Not authorized/,
  );
  await db.exec('SET LOCAL ROLE authenticated');
  expect(await scalar<number>('SELECT count(*)::int FROM audit_trail')).toBe(0);
  await actAs(manager);
  expect(
    await scalar<number>('SELECT count(*)::int FROM audit_trail'),
  ).toBeGreaterThan(0);
});

it('leaves the details of a sign-in empty in the export', () => {
  const csv = auditCsv([
    {
      at: '2026-12-29T10:00:00Z',
      actor_id: 'a',
      actor_name: 'Ada',
      kind: 'access',
      entries: [
        { id: '1', table: 'access', action: 'LOGIN', old: null, new: null },
      ],
    },
  ]);
  expect(csv.split('\r\n')[1]).toMatch(/"Signed in","",""$/);
});

it('stops spreadsheet formulas in the export', () => {
  const csv = auditCsv([
    {
      at: '2026-12-29T23:30:00Z',
      actor_id: null,
      actor_name: '=HYPERLINK("x")',
      kind: 'other',
      entries: [
        {
          id: '1',
          table: 'accounts',
          action: 'UPDATE',
          old: { name: 'Operating Vault', balance: 1 },
          new: { name: 'Operating Vault', balance: 2 },
        },
      ],
    },
  ]);
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  expect(csv).toContain('30 Dec 2026');
  expect(csv).toContain('Balance: ₦1.00 → ₦2.00');
});
