import { expect, it } from 'vitest';
import {
  admin,
  db,
  product,
  rerunCurrentMigrations,
  scalar,
  setupDatabase,
} from './helpers/database';

const asServer = 'SET LOCAL "request.jwt.claim.role"=\'service_role\'';

setupDatabase(`
  INSERT INTO ledger_entries(account_id,type,amount,description,created_at) VALUES
    ('ACC_1','CREDIT',100,'Sale','2026-09-01'),('ACC_2A','CREDIT',60,'Sale','2026-09-01'),
    ('ACC_2B','CREDIT',32,'Sale','2026-09-01'),('ACC_3','CREDIT',8,'Sale','2026-09-01'),
    ('ACC_3','DEBIT',300,'Partial Expense [food]','2026-09-02'),
    ('ACC_2B','DEBIT',200,'Inter-Account Loan to OpEx [food]','2026-09-02'),
    ('ACC_2A','DEBIT',50.25,'Restock payment','2026-09-03'),
    ('ACC_2A','DEBIT',70,'Restock payment','2026-09-04'),
    ('ACC_2A','CREDIT',70,'Payout release','2026-09-05');
  UPDATE accounts SET name='Operating Vault (Gross Sales)',balance=30550.25 WHERE id='ACC_1';
`);

async function balances() {
  const { rows } = await db.query<{ id: string; balance: number }>(
    'SELECT id,balance::float balance FROM accounts ORDER BY id',
  );
  const all = Object.fromEntries(rows.map((row) => [row.id, row.balance]));
  expect(all.ACC_1).toBe(all.ACC_2A + all.ACC_2B + all.ACC_3);
  return all;
}

const afterCorrection = {
  ACC_1: 30000,
  ACC_2A: 10000,
  ACC_2B: 10000,
  ACC_3: 10000,
};

it('takes earlier payments out of Account 1 once', async () => {
  expect(await balances()).toEqual(afterCorrection);
  const { rows } = await db.query(
    "SELECT account_id,type,amount::float amount,description FROM ledger_entries WHERE description LIKE 'Correction:%' ORDER BY amount DESC,type",
  );
  expect(rows).toEqual([
    {
      account_id: 'ACC_1',
      type: 'DEBIT',
      amount: 500,
      description:
        'Correction: Inter-Account Loan to OpEx [food], Partial Expense [food]',
    },
    {
      account_id: 'ACC_1',
      type: 'CREDIT',
      amount: 70,
      description: 'Correction: Payout release',
    },
    {
      account_id: 'ACC_1',
      type: 'DEBIT',
      amount: 70,
      description: 'Correction: Restock payment',
    },
    {
      account_id: 'ACC_1',
      type: 'DEBIT',
      amount: 50.25,
      description: 'Correction: Restock payment',
    },
  ]);
  await db.exec(asServer);
  await rerunCurrentMigrations();
  expect(await balances()).toEqual(afterCorrection);
});

it('corrects a failed payout even when its sale was refunded in full', async () => {
  await db.exec(`DELETE FROM schema_migrations WHERE version='v7'; DELETE FROM ledger_entries;
    UPDATE accounts SET balance=0;
    INSERT INTO ledger_entries(account_id,type,amount,description,created_at) VALUES
      ('ACC_1','CREDIT',100,'Sale','2026-09-01'),('ACC_2A','CREDIT',60,'Sale','2026-09-01'),
      ('ACC_2B','CREDIT',40,'Sale','2026-09-01'),
      ('ACC_2A','DEBIT',60,'Restock payment','2026-09-02'),
      ('ACC_2A','CREDIT',60,'Payout release','2026-09-03'),
      ('ACC_1','DEBIT',100,'Refund','2026-09-04'),('ACC_2A','DEBIT',60,'Refund','2026-09-04'),
      ('ACC_2B','DEBIT',40,'Refund','2026-09-04');`);
  await rerunCurrentMigrations();
  expect(await balances()).toEqual({
    ACC_1: 0,
    ACC_2A: 0,
    ACC_2B: 0,
    ACC_3: 0,
  });
});

it('drops the old gross sales name', async () => {
  expect(await scalar("SELECT name FROM accounts WHERE id='ACC_1'")).toBe(
    'Operating Vault',
  );
});

it('lowers Account 1 by the full restock, and gives it back when the payout fails', async () => {
  await db.exec(
    "UPDATE accounts SET balance=CASE id WHEN 'ACC_1' THEN 20100 ELSE 100 END WHERE id IN ('ACC_1','ACC_2A')",
  );
  const order = await scalar('SELECT record_restock(NULL,$1,2,150,100)', [
    await product(),
  ]);
  const before = await balances();
  await db.exec(asServer);
  const ref = await scalar('SELECT pay_restock($1,false)', [order]);
  expect(await balances()).toEqual({
    ACC_1: before.ACC_1 - 150,
    ACC_2A: 0,
    ACC_2B: before.ACC_2B - 50,
    ACC_3: before.ACC_3,
  });
  await db.query("SELECT reconcile_payout($1,'failed',150)", [ref]);
  await db.query("SELECT reconcile_payout($1,'failed',150)", [ref]);
  expect(await balances()).toEqual(before);
  await db.query('SELECT pay_restock($1)', [order]);
  expect((await balances()).ACC_1).toBe(before.ACC_1 - 150);
});

it('lowers Account 1 by the full expense, and gives it back when the payout is reversed', async () => {
  await db.exec(
    "UPDATE accounts SET balance=CASE id WHEN 'ACC_1' THEN 20030 ELSE 30 END WHERE id IN ('ACC_1','ACC_3')",
  );
  const request = await scalar(
    "SELECT record_expense_entry('Fuel','Generator',100)",
  );
  await db.query(
    "UPDATE approval_requests SET bank_code='058',account_number='0123456789',account_name='Ada' WHERE id=$1",
    [request],
  );
  const before = await balances();
  await db.exec(asServer);
  const ref = await scalar('SELECT resolve_approval($1,$2,true,true)', [
    request,
    admin,
  ]);
  const paid = {
    ACC_1: before.ACC_1 - 100,
    ACC_2A: before.ACC_2A,
    ACC_2B: before.ACC_2B - 70,
    ACC_3: 0,
  };
  expect(await balances()).toEqual(paid);
  await db.query("SELECT reconcile_payout($1,'success',100)", [ref]);
  expect(await balances()).toEqual(paid);
  await db.query("SELECT reconcile_payout($1,'reversed',100)", [ref]);
  expect(await balances()).toEqual(before);
});
