import { describe, expect, it } from 'vitest';
import {
  actAs,
  cashier,
  db,
  fails,
  manager,
  product,
  scalar,
  setupDatabase,
} from './helpers/database';

setupDatabase();

const today = "(now() AT TIME ZONE 'Africa/Lagos')::date";

async function creditSale() {
  return scalar(
    `SELECT record_credit_sale($1,1,'Ada',${today}+7,'Call first',NULL)`,
    [await product()],
  );
}

async function sale(id: string) {
  const { rows } = await db.query<{
    customer_name: string;
    customer_email: string | null;
    notes: string | null;
    days: number;
  }>(
    `SELECT customer_name,customer_email,notes,due_date-${today} AS days FROM credit_sales WHERE id=$1`,
    [id],
  );
  return rows[0];
}

describe('credit sale due dates', () => {
  it('accepts a sale due today and refuses one that is already late', async () => {
    const id = await product();
    await scalar(`SELECT record_credit_sale($1,1,'Ada',${today})`, [id]);
    await fails(
      `SELECT record_credit_sale($1,1,'Ada',${today}-1)`,
      [id],
      /due date cannot be in the past/i,
    );
    expect(
      await scalar('SELECT stock_quantity FROM products WHERE id=$1', [id]),
    ).toBe(9);
  });
});

describe('correcting a credit sale', () => {
  it('lets a cashier add the email and fix the name and notes', async () => {
    const id = await creditSale();
    await actAs(cashier);
    await db.query(
      `SELECT update_credit_sale($1,' Ada Obi ',' Ada@Example.com ',${today}+7,' ')`,
      [id],
    );
    expect(await sale(id)).toEqual({
      customer_name: 'Ada Obi',
      customer_email: 'ada@example.com',
      notes: null,
      days: 7,
    });
  });

  it('lets only managers move the due date', async () => {
    const id = await creditSale();
    await actAs(cashier);
    await fails(
      `SELECT update_credit_sale($1,'Ada',NULL,${today}+30,NULL)`,
      [id],
      /manager/i,
    );
    await actAs(manager);
    await db.query(
      `SELECT update_credit_sale($1,'Ada',NULL,${today}+30,NULL)`,
      [id],
    );
    expect((await sale(id)).days).toBe(30);
    await fails(
      `SELECT update_credit_sale($1,'Ada',NULL,${today}-1,NULL)`,
      [id],
      /past/i,
    );
  });

  it('can correct an overdue sale without changing its late date', async () => {
    const id = await creditSale();
    await db.query(`UPDATE credit_sales SET due_date=${today}-3 WHERE id=$1`, [
      id,
    ]);
    await actAs(cashier);
    await db.query(
      `SELECT update_credit_sale($1,'Ada','ada@example.com',${today}-3,NULL)`,
      [id],
    );
    expect(await sale(id)).toMatchObject({
      customer_email: 'ada@example.com',
      days: -3,
    });
  });

  it('refuses a blank name, a broken email, a closed due date, and unknown sales', async () => {
    const id = await creditSale();
    await fails(
      `SELECT update_credit_sale($1,' ',NULL,${today}+7,NULL)`,
      [id],
      /name/i,
    );
    await fails(
      `SELECT update_credit_sale($1,'Ada','ada',${today}+7,NULL)`,
      [id],
      /email/i,
    );
    await db.query("SELECT write_off_credit_sale($1,'Moved away')", [id]);
    await fails(
      `SELECT update_credit_sale($1,'Ada',NULL,${today}+9,NULL)`,
      [id],
      /closed/i,
    );
    await fails(
      `SELECT update_credit_sale(gen_random_uuid(),'Ada',NULL,NULL,NULL)`,
      [],
      /not found/i,
    );
  });

  it('is not open to anonymous callers', async () => {
    const id = await creditSale();
    await db.exec('SET LOCAL ROLE anon');
    await fails(
      `SELECT update_credit_sale($1,'Ada',NULL,NULL,NULL)`,
      [id],
      /permission denied/i,
    );
  });
});
