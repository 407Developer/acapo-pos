import { expect, it } from 'vitest';
import {
  actAs,
  actAsServer,
  cashier,
  creditSale,
  db,
  fails,
  product,
  scalar,
  setupDatabase,
} from './helpers/database';

setupDatabase();

async function later() {
  for (const table of ['transactions', 'stock_movements'])
    await db.query(
      `UPDATE ${table} SET created_at=clock_timestamp() WHERE created_at=now()`,
    );
}
async function sell(id: string, quantity: number, soldAt?: string) {
  const sale = await scalar(
    'SELECT process_checkout_cart($1::jsonb,$2,p_sold_at=>$3)',
    [JSON.stringify([{ product_id: id, quantity }]), 'Ada', soldAt],
  );
  await later();
  return sale;
}
async function restock(id: string, quantity: number) {
  await db.query('SELECT record_restock(NULL,$1,$2,600,100)', [id, quantity]);
  await later();
}
async function needs() {
  const { rows } = await db.query<{ product_id: string; quantity: number }>(
    'SELECT product_id,quantity FROM restock_needs',
  );
  return Object.fromEntries(rows.map((row) => [row.product_id, row.quantity]));
}

it('counts sold units until they are restocked, however much stock is left', async () => {
  const id = await product(500);
  expect(await needs()).not.toHaveProperty(id);
  await sell(id, 20);
  await creditSale([[id, 10]]);
  await later();
  expect((await needs())[id]).toBe(30);
  await restock(id, 10);
  expect((await needs())[id]).toBe(20);
  await restock(id, 20);
  expect(await needs()).not.toHaveProperty(id);
});

it('does not let extra stock hide a later sale', async () => {
  const id = await product(0);
  await restock(id, 50);
  await sell(id, 5);
  expect((await needs())[id]).toBe(5);
  await restock(id, 40);
  await sell(id, 3);
  expect((await needs())[id]).toBe(3);
});

it('puts a sale that was sent late before the restock that replaced it', async () => {
  const id = await product(100);
  await restock(id, 10);
  await sell(id, 10, new Date(Date.now() - 3_600_000).toISOString());
  expect(await needs()).not.toHaveProperty(id);
});

it('takes off units a customer brought back, and leaves corrections out', async () => {
  const id = await product(100);
  const sale = await sell(id, 8);
  const item = await scalar(
    'SELECT id FROM transaction_items WHERE transaction_id=$1',
    [sale],
  );
  await db.query("SELECT record_sale_return($1,3,'Unopened',true)", [item]);
  await later();
  expect((await needs())[id]).toBe(5);
  await db.query("SELECT record_sale_return($1,1,'Damaged',false)", [item]);
  await db.query("SELECT adjust_stock($1,-10,'Miscount')", [id]);
  await later();
  expect((await needs())[id]).toBe(5);
});

it('shows staff only the needs of their own organization', async () => {
  const id = await product(100);
  await sell(id, 4);
  const owner = '00000000-0000-4000-8000-000000000101';
  await db.query('INSERT INTO auth.users(id) VALUES($1)', [owner]);
  await actAsServer();
  await db.query("SELECT register_organization($1,'Ada Stores','Ada','hash')", [
    owner,
  ]);
  await actAs(cashier);
  await db.exec('SET LOCAL ROLE authenticated');
  expect((await needs())[id]).toBe(4);
  await actAs(owner);
  expect(await needs()).toEqual({});
  await db.exec('SET LOCAL ROLE anon');
  await fails('SELECT * FROM restock_needs', [], /permission denied/);
});
