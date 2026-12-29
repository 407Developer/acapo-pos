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

async function listed(id: string) {
  const { rows } = await db.query(
    'SELECT name,phone,email,credit_limit::float,owed::float,overdue::float FROM list_customers() WHERE id=$1',
    [id],
  );
  return rows[0];
}

describe('customers made from old credit sales', () => {
  it('joins the same name, keeps different emails apart, and keeps the sold goods', async () => {
    const { rows } = await db.query(
      `SELECT c.name,c.email,count(s.id)::int sales,sum(i.quantity)::int units,sum(s.total_cost)::float cost
       FROM customers c JOIN credit_sales s ON s.customer_id=c.id JOIN credit_sale_items i ON i.credit_sale_id=s.id
       GROUP BY c.id ORDER BY lower(c.name),c.email`,
    );
    expect(rows).toEqual([
      { name: 'bisi', email: 'bisi@example.com', sales: 2, units: 3, cost: 90 },
      { name: 'Chidi', email: 'c1@example.com', sales: 1, units: 1, cost: 30 },
      { name: 'Chidi', email: 'c2@example.com', sales: 1, units: 1, cost: 30 },
      { name: 'Chidi', email: null, sales: 1, units: 1, cost: 30 },
    ]);
  });

  it('gives an unpaid sale the email its customer already has', async () => {
    const { rows } = await db.query(
      "SELECT customer_name,customer_email FROM credit_sales WHERE lower(trim(customer_name))='bisi'",
    );
    expect(rows).toEqual([
      { customer_name: 'bisi', customer_email: 'bisi@example.com' },
      { customer_name: 'bisi', customer_email: 'bisi@example.com' },
    ]);
  });

  it('does not move stock or fill the audit trail while it converts them', async () => {
    expect(
      await scalar(
        "SELECT count(*)::int FROM audit_trail WHERE table_name IN ('customers','credit_sale_items')",
      ),
    ).toBe(0);
    expect(
      await scalar(
        "SELECT count(*)::int FROM stock_movements WHERE movement_type='credit_sale'",
      ),
    ).toBe(0);
  });
});

describe('saving customers', () => {
  it('corrects the name and email on unpaid sales, but not on closed ones', async () => {
    const id = await customer();
    const rice = await product();
    const paid = await creditSale([[rice, 1]], id);
    await db.query('SELECT settle_credit_sale($1)', [paid]);
    const open = await creditSale([[rice, 1]], id);
    await actAs(cashier);
    await db.query(
      "SELECT save_customer($1,' Ada Obi ','0803 123 4567',' Ada@Example.com ')",
      [id],
    );
    expect(await listed(id)).toMatchObject({
      name: 'Ada Obi',
      phone: '08031234567',
      email: 'ada@example.com',
      owed: 100,
    });
    const names = 'SELECT customer_name FROM credit_sales WHERE id=$1';
    expect(await scalar(names, [open])).toBe('Ada Obi');
    expect(await scalar(names, [paid])).toBe('Ada');
  });

  it('refuses wrong details and exact duplicates', async () => {
    const id = await customer();
    await fails("SELECT save_customer(NULL,' ')", [], /name/i);
    await fails("SELECT save_customer(NULL,'Ada',NULL,'ada')", [], /email/i);
    await fails("SELECT save_customer(NULL,'Ada','call me')", [], /phone/i);
    await fails("SELECT save_customer(NULL,'ADA')", [], /already exists/i);
    await fails(
      "SELECT save_customer($1,'Ada',NULL,NULL,-1)",
      [id],
      /credit limit/i,
    );
    await fails(
      "SELECT save_customer(gen_random_uuid(),'Ada')",
      [],
      /not found/i,
    );
  });

  it('is closed to anonymous callers and to direct edits by staff', async () => {
    await customer();
    await db.exec('SET LOCAL ROLE anon');
    await fails('SELECT * FROM list_customers()', [], /permission denied/i);
    await db.exec('SET LOCAL ROLE authenticated');
    await fails("UPDATE customers SET name='X'", [], /permission denied/i);
    expect(
      await scalar<number>('SELECT count(*)::int FROM customers'),
    ).toBeGreaterThan(0);
  });
});

describe('credit limits', () => {
  it('lets only managers set a limit, and a cashier can still edit the rest', async () => {
    const id = await customer();
    const setLimit = "SELECT save_customer($1,'Ada','08031234567',NULL,$2)";
    await actAs(cashier);
    await fails(setLimit, [id, 250], /manager/i);
    await actAs(manager);
    await db.query(setLimit, [id, 250]);
    await actAs(cashier);
    await db.query(setLimit, [id, 250]);
    await fails(setLimit, [id, null], /manager/i);
    expect(await listed(id)).toMatchObject({ credit_limit: 250 });
  });

  it('counts what the customer still owes', async () => {
    const id = await customer();
    const rice = await product();
    await db.query("SELECT save_customer($1,'Ada',NULL,NULL,250)", [id]);
    const first = await creditSale([[rice, 2]], id);
    const again = [JSON.stringify([{ product_id: rice, quantity: 1 }]), id];
    await fails(
      'SELECT record_credit_sale($1,$2)',
      again,
      /over the credit limit of ₦250.00 for Ada, who already owes ₦200.00/,
    );
    await db.query('SELECT record_credit_payment($1,50)', [first]);
    await db.query('SELECT record_credit_sale($1,$2)', again);
    expect(await listed(id)).toMatchObject({ owed: 250, overdue: 0 });
    await db.query(
      "UPDATE credit_sales SET due_date='2020-01-01' WHERE id=$1",
      [first],
    );
    expect(await listed(id)).toMatchObject({ owed: 250, overdue: 150 });
  });
});
