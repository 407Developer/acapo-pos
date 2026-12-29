import { expect, it } from 'vitest';
import {
  actAs,
  cashier,
  creditSale,
  db,
  fails,
  product,
  scalar,
  setupDatabase,
} from './helpers/database';

setupDatabase();

async function balances() {
  const { rows } = await db.query<{ id: string; balance: number }>(
    'SELECT id,balance::float-10000 balance FROM accounts ORDER BY id',
  );
  return Object.fromEntries(rows.map((row) => [row.id, row.balance]));
}

async function state(id: string) {
  const { rows } = await db.query(
    'SELECT status,total_amount::float total,amount_paid::float paid FROM credit_sales WHERE id=$1',
    [id],
  );
  return rows[0];
}

async function item(sale: string, productId: string) {
  return scalar(
    'SELECT id FROM credit_sale_items WHERE credit_sale_id=$1 AND product_id=$2',
    [sale, productId],
  );
}

const returnGoods = "SELECT record_credit_return($1,$2,'Torn bag',$3)";

it('lowers an unpaid debt without moving money, and puts goods back', async () => {
  const rice = await product();
  const sale = await creditSale([[rice, 3]]);
  await db.query(returnGoods, [await item(sale, rice), 1, true]);
  expect(await state(sale)).toEqual({
    status: 'outstanding',
    total: 200,
    paid: 0,
  });
  expect(await balances()).toEqual({
    ACC_1: 0,
    ACC_2A: 0,
    ACC_2B: 0,
    ACC_3: 0,
  });
  expect(
    await scalar('SELECT stock_quantity FROM products WHERE id=$1', [rice]),
  ).toBe(8);
  await db.query('SELECT settle_credit_sale($1)', [sale]);
  expect(await balances()).toEqual({
    ACC_1: 200,
    ACC_2A: 120,
    ACC_2B: 64,
    ACC_3: 16,
  });
});

it('refunds only what was paid above the new total', async () => {
  const rice = await product();
  const sale = await creditSale([[rice, 3]]);
  await db.query('SELECT record_credit_payment($1,250)', [sale]);
  await db.query(returnGoods, [await item(sale, rice), 1, false]);
  expect(await state(sale)).toEqual({ status: 'paid', total: 200, paid: 200 });
  expect(await balances()).toEqual({
    ACC_1: 200,
    ACC_2A: 120,
    ACC_2B: 64,
    ACC_3: 16,
  });
  const report = await scalar<Record<string, number>>(
    'SELECT get_report_summary()',
  );
  expect(report.refunds).toBe(50);
  expect(
    await scalar('SELECT stock_quantity FROM products WHERE id=$1', [rice]),
  ).toBe(7);
});

it('gives back every kobo when all goods return', async () => {
  const rice = await product(10, 33.33, 100);
  const oil = await product(10, 77.77, 90);
  const sale = await creditSale([
    [rice, 1],
    [oil, 2],
  ]);
  await db.query('SELECT record_credit_payment($1,33.33)', [sale]);
  await db.query('SELECT record_credit_payment($1,123.45)', [sale]);
  await db.query(returnGoods, [await item(sale, oil), 1, true]);
  await db.query(returnGoods, [await item(sale, oil), 1, true]);
  await db.query(returnGoods, [await item(sale, rice), 1, true]);
  expect(await state(sale)).toEqual({ status: 'returned', total: 0, paid: 0 });
  expect(await balances()).toEqual({
    ACC_1: 0,
    ACC_2A: 0,
    ACC_2B: 0,
    ACC_3: 0,
  });
  const report = await scalar<Record<string, number>>(
    'SELECT get_report_summary()',
  );
  expect(report.refunds).toBe(156.78);
  await fails('SELECT record_credit_payment($1,1)', [sale], /outstanding/);
});

it('credits the products the customer kept in the top products', async () => {
  const rice = await product();
  const oil = await product();
  await db.query("UPDATE products SET name='Oil' WHERE id=$1", [oil]);
  const sale = await creditSale([
    [rice, 1],
    [oil, 1],
  ]);
  await db.query(returnGoods, [await item(sale, rice), 1, true]);
  await db.query('SELECT settle_credit_sale($1)', [sale]);
  const report = await scalar<{
    top_products: { product_name: string; revenue: number }[];
  }>('SELECT get_report_summary()');
  expect(report.top_products).toContainEqual({
    product_name: 'Oil',
    revenue: 100,
  });
  expect(
    report.top_products.find((row) => row.product_name === 'Rice')?.revenue ??
      0,
  ).toBe(0);
});

it('keeps an old report the same when goods come back later', async () => {
  const rice = await product();
  const oil = await product();
  await db.query("UPDATE products SET name='Oil' WHERE id=$1", [oil]);
  const sale = await creditSale([
    [rice, 1],
    [oil, 1],
  ]);
  await db.query('SELECT record_credit_payment($1,100)', [sale]);
  await db.query(
    "UPDATE credit_payments SET created_at=now()-interval '2 days' WHERE credit_sale_id=$1",
    [sale],
  );
  const top = async (from: string, to: string) =>
    Object.fromEntries(
      (
        await scalar<{
          top_products: { product_name: string; revenue: number }[];
        }>(
          `SELECT get_report_summary(now()-interval '${from}',now()-interval '${to}')`,
        )
      ).top_products.map((row) => [row.product_name, row.revenue]),
    );
  expect(await top('3 days', '1 day')).toEqual({ Rice: 50, Oil: 50 });
  await db.query(returnGoods, [await item(sale, rice), 1, true]);
  expect(await top('3 days', '1 day')).toEqual({ Rice: 50, Oil: 50 });
  const now = await top('3 days', '-1 day');
  expect(now).toMatchObject({ Oil: 100 });
  expect(now).not.toHaveProperty('Rice');
});

it('leaves products without sales in the period out of the top products', async () => {
  const rice = await product();
  const sale = await creditSale([[rice, 1]]);
  await db.query('SELECT record_credit_payment($1,50)', [sale]);
  await db.query(
    "UPDATE credit_payments SET created_at=now()-interval '3 days' WHERE credit_sale_id=$1",
    [sale],
  );
  const report = await scalar<{ top_products: object[] }>(
    "SELECT get_report_summary(now()-interval '2 days',now()-interval '1 day')",
  );
  expect(report.top_products).toEqual([]);
});

it('shares a payment between products without adding kobo', async () => {
  const names = ['Rice', 'Oil', 'Salt'];
  const goods = [];
  for (const name of names) {
    const id = await product();
    await db.query('UPDATE products SET name=$1 WHERE id=$2', [name, id]);
    goods.push(id);
  }
  const sale = await creditSale(goods.map((id) => [id, 1]));
  await db.query('SELECT record_credit_payment($1,0.05)', [sale]);
  await db.query('SELECT record_credit_payment($1,0.05)', [sale]);
  await db.query('SELECT record_credit_payment($1,0.05)', [sale]);
  const report = await scalar<{
    top_products: { product_name: string; revenue: number }[];
  }>("SELECT get_report_summary(now(),now()+interval '1 day')");
  expect(report.top_products.map((row) => row.revenue)).toEqual([
    0.05, 0.05, 0.05,
  ]);
});

const returnOnce = "SELECT record_credit_return($1,$2,'Torn bag',true,$3,$4)";
const key = '00000000-0000-4000-8000-0000000000aa';

it('records a return once when the same try is sent again', async () => {
  const rice = await product();
  const sale = await creditSale([[rice, 3]]);
  await db.query('SELECT record_credit_payment($1,250)', [sale]);
  const id = await item(sale, rice);
  const first = await scalar(returnOnce, [id, 1, 50, key]);
  expect(await scalar(returnOnce, [id, 1, 50, key])).toBe(first);
  expect(await state(sale)).toEqual({ status: 'paid', total: 200, paid: 200 });
  expect(
    await scalar('SELECT stock_quantity FROM products WHERE id=$1', [rice]),
  ).toBe(8);
  await fails(returnOnce, [id, 2, 150, key], /already recorded/);
});

it('stops when a payment changed the money to give back', async () => {
  const rice = await product();
  const sale = await creditSale([[rice, 3]]);
  const id = await item(sale, rice);
  await db.query('SELECT record_credit_payment($1,250)', [sale]);
  await fails(returnOnce, [id, 1, 0, key], /debt changed/);
  expect(await state(sale)).toEqual({
    status: 'outstanding',
    total: 300,
    paid: 250,
  });
});

it('sends goods paid for before the upgrade to the Returns page', async () => {
  const rice = await product();
  const sale = await creditSale([[rice, 1]]);
  await db.query('SELECT record_credit_payment($1,100)', [sale]);
  await db.query(
    'UPDATE credit_payments SET transaction_id=NULL WHERE credit_sale_id=$1',
    [sale],
  );
  await fails(returnGoods, [await item(sale, rice), 1, true], /Returns page/);
});

it('refuses cashiers, too many goods, no reason, and written-off sales', async () => {
  const rice = await product();
  const sale = await creditSale([[rice, 2]]);
  const id = await item(sale, rice);
  await actAs(cashier);
  await fails(returnGoods, [id, 1, true], /Not authorized/);
  await actAs('00000000-0000-4000-8000-000000000001');
  await db.query(returnGoods, [id, 1, true]);
  await fails(returnGoods, [id, 2, true], /exceeds/);
  await fails(returnGoods, [id, 0, true], /quantity/i);
  await fails("SELECT record_credit_return($1,1,' ',true)", [id], /reason/);
  await db.query("SELECT write_off_credit_sale($1,'Moved away')", [sale]);
  await fails(returnGoods, [id, 1, true], /written-off/);
});
