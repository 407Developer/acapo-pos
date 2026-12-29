import { expect, it } from 'vitest';
import {
  creditSale,
  db,
  product,
  rerunCurrentMigrations,
  scalar,
  setupDatabase,
} from './helpers/database';

const unpaid = '00000000-0000-4000-8000-000000000041';
const paid = '00000000-0000-4000-8000-000000000042';

setupDatabase(`
  CREATE TABLE credit_returns(
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), credit_sale_id UUID NOT NULL REFERENCES credit_sales(id),
    quantity INT NOT NULL CHECK(quantity>0), refund_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(refund_amount>=0),
    cost_amount NUMERIC(12,2) NOT NULL DEFAULT 0, expense_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    reason TEXT NOT NULL CHECK(length(trim(reason))>0), restock BOOLEAN NOT NULL DEFAULT true,
    created_by UUID REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
  CREATE INDEX credit_returns_sale ON credit_returns(credit_sale_id);
  CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON credit_returns FOR EACH ROW EXECUTE FUNCTION log_audit();
  ALTER TABLE credit_sales ADD COLUMN return_reason TEXT;
  ALTER TABLE credit_sales DROP CONSTRAINT credit_sales_status_check;
  ALTER TABLE credit_sales ADD CONSTRAINT credit_sales_status_check CHECK(status IN ('outstanding','paid','written_off','returned'));
  CREATE FUNCTION return_credit_sale(p_credit_sale_id UUID,p_reason TEXT,p_restock BOOLEAN DEFAULT true) RETURNS UUID LANGUAGE sql AS 'SELECT NULL::uuid';
  INSERT INTO schema_migrations(version) VALUES('v3');
  INSERT INTO credit_sales(id,customer_name,product_id,product_name,quantity,unit_price,cost_price,total_amount,amount_paid,status,return_reason,resolved_at) VALUES
    ('${unpaid}','Dayo','00000000-0000-4000-8000-000000000010','Legacy',3,50,30,150,0,'returned','Wrong size',now()),
    ('${paid}','Efe','00000000-0000-4000-8000-000000000010','Legacy',1,50,30,50,50,'returned','Torn bag',now());
  INSERT INTO credit_payments(credit_sale_id,amount,cost_amount,expense_amount,reference) VALUES('${paid}',50,30,4,'legacy_${paid}');
  INSERT INTO credit_returns(credit_sale_id,quantity,refund_amount,cost_amount,expense_amount,reason) VALUES('${unpaid}',3,0,0,0,'Wrong size');
  INSERT INTO credit_returns(credit_sale_id,quantity,refund_amount,cost_amount,expense_amount,reason) VALUES('${paid}',1,50,30,4,'Torn bag');
`);

async function earlierReturns() {
  const { rows } = await db.query(
    `SELECT s.customer_name customer,s.status,s.total_amount::float total,s.amount_paid::float paid,s.total_cost::float cost,
      i.product_name product,r.quantity,r.amount::float amount,r.refund_amount::float refund,r.reason
    FROM credit_sales s JOIN credit_sale_items i ON i.credit_sale_id=s.id JOIN credit_returns r ON r.credit_sale_item_id=i.id
    WHERE s.id IN ($1,$2) ORDER BY s.id`,
    [unpaid, paid],
  );
  return rows;
}

it('keeps returns recorded before sales had several products', async () => {
  const closed = { status: 'returned', total: 0, paid: 0, cost: 0 };
  const expected = [
    {
      ...closed,
      customer: 'Dayo',
      product: 'Legacy',
      quantity: 3,
      amount: 150,
      refund: 0,
      reason: 'Wrong size',
    },
    {
      ...closed,
      customer: 'Efe',
      product: 'Legacy',
      quantity: 1,
      amount: 50,
      refund: 50,
      reason: 'Torn bag',
    },
  ];
  expect(await earlierReturns()).toEqual(expected);
  await rerunCurrentMigrations();
  expect(await earlierReturns()).toEqual(expected);
});

it('names the goods of earlier returns in the audit trail', async () => {
  const events = await scalar<{
    events: {
      entries: { table: string; new: { product_name: string } }[];
    }[];
  }>("SELECT get_audit_events('-infinity','infinity',NULL,'return')");
  const returned = events.events
    .flatMap((event) => event.entries)
    .filter((entry) => entry.table === 'credit_returns');
  expect(returned.map((entry) => entry.new.product_name)).toEqual([
    'Legacy',
    'Legacy',
  ]);
});

it('takes new returns after the change', async () => {
  const rice = await product();
  const sale = await creditSale([[rice, 2]]);
  await db.query(
    "SELECT record_credit_return((SELECT id FROM credit_sale_items WHERE credit_sale_id=$1),1,'Torn bag')",
    [sale],
  );
  expect(
    await scalar('SELECT total_amount::float FROM credit_sales WHERE id=$1', [
      sale,
    ]),
  ).toBe(100);
});
