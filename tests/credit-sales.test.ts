import { describe, expect, it } from 'vitest';
import {
  actAs,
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

const today = "(now() AT TIME ZONE 'Africa/Lagos')::date";

async function sale(id: string) {
  const { rows } = await db.query<{
    notes: string | null;
    days: number;
  }>(`SELECT notes,due_date-${today} AS days FROM credit_sales WHERE id=$1`, [
    id,
  ]);
  return rows[0];
}

async function issue(due = `${today}+7`) {
  return creditSale([[await product(), 1]], undefined, due);
}

describe('selling on credit', () => {
  it('accepts a sale due today and refuses one that is already late', async () => {
    const id = await product();
    const ada = await customer();
    await creditSale([[id, 1]], ada, today);
    await fails(
      `SELECT record_credit_sale($1,$2,${today}-1)`,
      [JSON.stringify([{ product_id: id, quantity: 1 }]), ada],
      /due date cannot be in the past/i,
    );
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [id]),
    ).toBe(9);
  });

  it('puts several products on one debt and moves stock once per product', async () => {
    const rice = await product(10, 60, 100);
    const oil = await product(5, 200, 250);
    const id = await creditSale([
      [rice, 1],
      [oil, 2],
      [rice, 2],
    ]);
    const { rows } = await db.query(
      'SELECT product_name,quantity,total_amount::float total,total_cost::float cost,status FROM credit_sales WHERE id=$1',
      [id],
    );
    expect(rows[0]).toEqual({
      product_name: 'Rice, Rice',
      quantity: 5,
      total: 800,
      cost: 580,
      status: 'outstanding',
    });
    const moves = await db.query(
      'SELECT quantity_change FROM stock_movements WHERE reference_id=$1 ORDER BY 1',
      [id],
    );
    expect(moves.rows).toEqual([
      { quantity_change: -3 },
      { quantity_change: -2 },
    ]);
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [rice]),
    ).toBe(7);
  });

  it('records a repeated submission once', async () => {
    const id = await product();
    const args = [
      JSON.stringify([{ product_id: id, quantity: 1 }]),
      await customer(),
      '00000000-0000-4000-8000-0000000000bb',
    ];
    const sql = 'SELECT record_credit_sale($1,$2,NULL,NULL,$3)';
    expect(await scalar(sql, args)).toBe(await scalar(sql, args));
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [id]),
    ).toBe(9);
  });

  it('changes nothing when one product is short or the request is wrong', async () => {
    const rice = await product();
    const oil = await product(1);
    const ada = await customer();
    const sql = 'SELECT record_credit_sale($1,$2)';
    const items = (list: unknown) => [JSON.stringify(list), ada];
    await fails(
      sql,
      items([
        { product_id: rice, quantity: 1 },
        { product_id: oil, quantity: 2 },
      ]),
      /Insufficient stock/,
    );
    for (const quantity of [0, -1, 1.5, '', null]) {
      await fails(sql, items([{ product_id: rice, quantity }]), /quantity/);
    }
    await fails(sql, items([]), /between 1 and 100/);
    await fails(
      sql,
      [JSON.stringify([{ product_id: rice, quantity: 1 }]), null],
      /customer/i,
    );
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [rice]),
    ).toBe(10);
  });
});

describe('correcting a credit sale', () => {
  it('lets a cashier change the notes', async () => {
    const id = await issue();
    await actAs(cashier);
    await db.query(`SELECT update_credit_sale($1,${today}+7,' ')`, [id]);
    expect(await sale(id)).toEqual({ notes: null, days: 7 });
  });

  it('lets only managers move the due date', async () => {
    const id = await issue();
    await actAs(cashier);
    await fails(
      `SELECT update_credit_sale($1,${today}+30,NULL)`,
      [id],
      /manager/i,
    );
    await actAs(manager);
    await db.query(`SELECT update_credit_sale($1,${today}+30,NULL)`, [id]);
    expect((await sale(id)).days).toBe(30);
    await fails(`SELECT update_credit_sale($1,${today}-1,NULL)`, [id], /past/i);
  });

  it('can correct an overdue sale without changing its late date', async () => {
    const id = await issue();
    await db.query(`UPDATE credit_sales SET due_date=${today}-3 WHERE id=$1`, [
      id,
    ]);
    await actAs(cashier);
    await db.query(`SELECT update_credit_sale($1,${today}-3,'Rang twice')`, [
      id,
    ]);
    expect(await sale(id)).toEqual({ notes: 'Rang twice', days: -3 });
  });

  it('refuses a closed due date and unknown sales', async () => {
    const id = await issue();
    await db.query("SELECT write_off_credit_sale($1,'Moved away')", [id]);
    await fails(
      `SELECT update_credit_sale($1,${today}+9,NULL)`,
      [id],
      /closed/i,
    );
    await fails(
      `SELECT update_credit_sale(gen_random_uuid(),NULL,NULL)`,
      [],
      /not found/i,
    );
  });

  it('is not open to anonymous callers', async () => {
    const id = await issue();
    await db.exec('SET LOCAL ROLE anon');
    await fails(
      `SELECT update_credit_sale($1,NULL,NULL)`,
      [id],
      /permission denied/i,
    );
  });
});
