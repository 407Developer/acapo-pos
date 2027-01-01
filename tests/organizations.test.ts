import { beforeEach, describe, expect, it } from 'vitest';
import {
  actAs,
  actAsServer,
  admin,
  cashier,
  creditSale,
  customer,
  currentMigrations,
  db,
  emptyDatabase,
  fails,
  firstMigrations,
  manager,
  migrationSql,
  product,
  scalar,
  setupDatabase,
} from './helpers/database';

setupDatabase();

const owner = '00000000-0000-4000-8000-000000000101';
const stranger = '00000000-0000-4000-8000-000000000102';
const tables = [
  'products',
  'accounts',
  'ledger_entries',
  'expenses',
  'transactions',
  'transaction_items',
  'user_profiles',
  'approval_requests',
  'credit_sales',
  'credit_payments',
  'credit_sale_items',
  'credit_returns',
  'customers',
  'vendors',
  'restock_orders',
  'stock_movements',
  'sale_returns',
  'audit_trail',
];

async function register(userId = owner, name = 'Ada Stores') {
  await db.query('INSERT INTO auth.users(id) VALUES($1)', [userId]);
  await actAsServer();
  return scalar("SELECT register_organization($1,$2,'Ada','hash')", [
    userId,
    name,
  ]);
}

async function asBrowser(userId: string) {
  await actAs(userId);
  await db.exec('SET LOCAL ROLE authenticated');
}

const cart = (productId: string, quantity = 1) => [
  JSON.stringify([{ product_id: productId, quantity }]),
];
const sell =
  "SELECT process_checkout_cart($1::jsonb,'Walk-in',gen_random_uuid())";

describe('registration', () => {
  it('starts with one admin, four empty accounts and nothing else', async () => {
    const id = await register();
    await asBrowser(owner);
    expect((await db.query('SELECT id,name FROM organizations')).rows).toEqual([
      { id, name: 'Ada Stores' },
    ]);
    expect(
      (await db.query('SELECT id,balance::int FROM accounts ORDER BY id')).rows,
    ).toEqual(
      ['ACC_1', 'ACC_2A', 'ACC_2B', 'ACC_3'].map((id) => ({ id, balance: 0 })),
    );
    expect((await db.query('SELECT id,role FROM user_profiles')).rows).toEqual([
      { id: owner, role: 'admin' },
    ]);
    for (const name of ['products', 'customers', 'transactions', 'vendors'])
      expect(await scalar(`SELECT count(*)::int FROM ${name}`)).toBe(0);
  });

  it('takes only a real name and an account without an organization', async () => {
    await register();
    await fails(
      "SELECT register_organization($1,'Second','Ada','hash')",
      [owner],
      /already belongs/,
    );
    await fails(
      "SELECT register_organization($1,'  ','Ada','hash')",
      [stranger],
      /name is required/,
    );
  });

  it('is closed to the browser', async () => {
    await asBrowser(cashier);
    await fails(
      "SELECT register_organization($1,'Mine','Ada','hash')",
      [stranger],
      /permission denied/i,
    );
    await fails(
      "INSERT INTO organizations(name) VALUES('Mine')",
      [],
      /permission denied/i,
    );
  });

  it('stops when too many organizations register in one hour', async () => {
    await db.exec(
      "INSERT INTO organizations(name) SELECT 'Shop '||n FROM generate_series(1,20) n",
    );
    await db.query('INSERT INTO auth.users(id) VALUES($1)', [owner]);
    await actAsServer();
    const attempt =
      "SELECT register_organization($1,'Ada Stores','Ada','hash')";
    await fails(attempt, [owner], /Too many new organizations/);
    await db.exec(
      "UPDATE organizations SET created_at=now()-interval '2 hours'",
    );
    expect(await scalar(attempt, [owner])).toBeTruthy();
  });
});

const beforeV8 = currentMigrations.slice(0, currentMigrations.indexOf('v8'));

it('a new installation has no organization until somebody registers', async () => {
  const fresh = await emptyDatabase();
  for (const name of [...firstMigrations, ...currentMigrations])
    await fresh.exec(migrationSql(name));
  const count = async (table: string) =>
    (await fresh.query(`SELECT count(*)::int AS n FROM ${table}`)).rows;
  for (const table of ['organizations', 'accounts'])
    expect(await count(table)).toEqual([{ n: 0 }]);
  await fresh.query('INSERT INTO auth.users(id) VALUES($1)', [owner]);
  await fresh.query(
    "SELECT register_organization($1,'Ada Stores','Ada','hash')",
    [owner],
  );
  expect(await count('organizations')).toEqual([{ n: 1 }]);
  expect(await count('accounts')).toEqual([{ n: 4 }]);
  await fresh.close();
});

it('refuses to guess who owns old records when no staff are left', async () => {
  const old = await emptyDatabase();
  for (const name of [...firstMigrations, ...beforeV8])
    await old.exec(migrationSql(name));
  await old.query('INSERT INTO auth.users(id) VALUES($1)', [owner]);
  await old.query(
    "INSERT INTO user_profiles(id,full_name,role,pin_hash) VALUES($1,'Ada','admin','hash')",
    [owner],
  );
  await old.query('DELETE FROM user_profiles');
  const records = async () =>
    (await old.query('SELECT id FROM audit_trail ORDER BY id')).rows;
  const before = await records();
  await expect(old.exec(migrationSql('v8'))).rejects.toThrow(
    /records but no staff/,
  );
  await old.exec('ROLLBACK');
  expect(await records()).toEqual(before);
  await old.close();
});

it('keeps an account that somebody added before there were staff', async () => {
  const old = await emptyDatabase();
  for (const name of [...firstMigrations, ...beforeV8])
    await old.exec(migrationSql(name));
  await old.exec("INSERT INTO accounts(id,name) VALUES('ACC_9','Savings')");
  await expect(old.exec(migrationSql('v8'))).rejects.toThrow(
    /records but no staff/,
  );
  await old.exec('ROLLBACK');
  expect(
    (await old.query("SELECT name FROM accounts WHERE id='ACC_9'")).rows,
  ).toEqual([{ name: 'Savings' }]);
  await old.close();
});

describe('two organizations', () => {
  let first: string;
  let org: string;
  let theirProduct: string;
  let theirCustomer: string;
  let theirSale: string;

  beforeEach(async () => {
    first = await scalar("SELECT id FROM organizations WHERE name='Jobon Ltd'");
    theirProduct = await product();
    theirCustomer = await customer('Bola');
    theirSale = await creditSale([[theirProduct, 1]], theirCustomer);
    await db.query(sell, cart(theirProduct));
    org = await register();
  });

  it('see only their own records in every table', async () => {
    for (const [user, own] of [
      [owner, org],
      [admin, first],
    ]) {
      for (const name of tables) {
        const expected = await scalar(
          `SELECT count(*)::int FROM ${name} WHERE organization_id=$1`,
          [own],
        );
        await asBrowser(user);
        expect(await scalar(`SELECT count(*)::int FROM ${name}`), name).toBe(
          expected,
        );
        await db.exec('RESET ROLE');
      }
      await asBrowser(user);
      expect((await db.query('SELECT id FROM organizations')).rows).toEqual([
        { id: own },
      ]);
      await db.exec('RESET ROLE');
    }
  });

  it('cannot change each other through the browser', async () => {
    await asBrowser(owner);
    expect(
      (
        await db.query('UPDATE products SET sell_price=1 WHERE id=$1', [
          theirProduct,
        ])
      ).affectedRows,
    ).toBe(0);
    expect(
      (await db.query('DELETE FROM products WHERE id=$1', [theirProduct]))
        .affectedRows,
    ).toBe(0);
    await fails(
      "INSERT INTO products(organization_id,name,sku,cost_price,sell_price) VALUES($1,'Spy','spy',1,2)",
      [first],
      /row-level security/,
    );
  });

  it('cannot use each other through the app functions', async () => {
    await asBrowser(owner);
    await fails(sell, cart(theirProduct), /Insufficient stock/);
    await fails(
      'SELECT record_credit_payment($1,10)',
      [theirSale],
      /Credit sale not found/,
    );
    await fails(
      'SELECT update_team_member($1,$2,true)',
      [cashier, 'admin'],
      /Team member not found/,
    );
    await fails(
      'SELECT record_credit_sale($1,$2,NULL,NULL)',
      [...cart(theirProduct), theirCustomer],
      /Choose a customer/,
    );
  });

  it('keep their own money, customers and product codes', async () => {
    const before = await scalar(
      "SELECT balance FROM accounts WHERE id='ACC_1' AND organization_id<>$1",
      [org],
    );
    await actAs(owner);
    const mine = await scalar(
      "INSERT INTO products(name,sku,cost_price,sell_price,stock_quantity,organization_id) VALUES('Legacy','legacy',60,100,5,$1) RETURNING id",
      [org],
    );
    await db.exec('SET LOCAL ROLE authenticated');
    expect(await customer('Bola')).not.toBe(theirCustomer);
    await db.query(sell, cart(mine, 2));
    expect(
      (await db.query('SELECT id,balance::int FROM accounts ORDER BY id')).rows,
    ).toEqual([
      { id: 'ACC_1', balance: 200 },
      { id: 'ACC_2A', balance: 120 },
      { id: 'ACC_2B', balance: 64 },
      { id: 'ACC_3', balance: 16 },
    ]);
    expect(
      await scalar(
        "SELECT (get_report_summary(now()-interval '1 day',now()+interval '1 day')->>'revenue')::numeric::int",
      ),
    ).toBe(200);
    await db.exec('RESET ROLE');
    expect(
      await scalar(
        "SELECT balance FROM accounts WHERE id='ACC_1' AND organization_id<>$1",
        [org],
      ),
    ).toBe(before);
  });

  it('can use the same credit request keys and payment references, and sell with their own checkout key', async () => {
    const key = '00000000-0000-4000-8000-000000000201';
    const sale = "SELECT process_checkout_cart($1::jsonb,'Walk-in',$2)";
    const credit = 'SELECT record_credit_sale($1,$2,NULL,NULL,$3)';
    const giveBack =
      "SELECT record_credit_return((SELECT id FROM credit_sale_items WHERE credit_sale_id=$1),1,'Spoilt',true,NULL,$2)";
    for (const user of [admin, owner]) {
      await actAs(user);
      const stock = await product();
      const buyer = await customer('Chika');
      await db.exec('SET LOCAL ROLE authenticated');
      await db.query(sale, [...cart(stock), user]);
      const sold = await scalar(credit, [...cart(stock, 2), buyer, key]);
      await db.query("SELECT record_credit_payment($1,10,'same')", [sold]);
      await db.query(giveBack, [sold, key]);
      await db.exec('RESET ROLE');
    }
  });

  it('are kept apart when the server works for one of them', async () => {
    await actAsServer(org);
    await db.exec('SET LOCAL ROLE service_role');
    await fails(
      'SELECT record_credit_payment($1,10)',
      [theirSale],
      /Credit sale not found/,
    );
    await db.exec('RESET ROLE');
    await actAsServer();
    await db.exec('SET LOCAL ROLE service_role');
    await db.query('SELECT record_credit_payment($1,10)', [theirSale]);
  });

  it('let only their own admin change their details', async () => {
    const rename = "UPDATE organizations SET name='New name'";
    await asBrowser(owner);
    expect((await db.query(rename)).affectedRows).toBe(1);
    await fails(
      'UPDATE organizations SET online_payments=true',
      [],
      /permission denied/i,
    );
    await db.exec('RESET ROLE');
    await asBrowser(manager);
    expect((await db.query(rename)).affectedRows).toBe(0);
    expect(await scalar('SELECT name FROM organizations')).toBe('Jobon Ltd');
  });
});

describe('team roles', () => {
  const update = 'SELECT update_team_member($1,$2,$3)';

  it('change only when an admin asks', async () => {
    for (const user of [cashier, manager]) {
      await asBrowser(user);
      await fails(update, [cashier, 'admin', true], /Only an admin/);
      await fails("UPDATE user_profiles SET role='admin'", [], /permission/i);
      await db.exec('RESET ROLE');
    }
    await asBrowser(admin);
    await db.query(update, [cashier, 'manager', true]);
    await actAs(cashier);
    expect(await scalar('SELECT app_role()')).toBe('manager');
  });

  it('keep at least one active admin', async () => {
    await asBrowser(admin);
    await fails(update, [admin, 'cashier', true], /one active admin/);
    await fails(update, [admin, 'admin', false], /one active admin/);
    await db.query(update, [manager, 'admin', true]);
    await db.query(update, [admin, 'cashier', true]);
  });

  it('let an admin leave when another active admin stays', async () => {
    await asBrowser(admin);
    await db.query(update, [manager, 'admin', true]);
    await db.query(update, [admin, 'admin', false]);
    expect(await scalar('SELECT app_role()')).toBeNull();
    await actAs(manager);
    await fails(update, [manager, 'admin', false], /one active admin/);
  });

  it('change only what the admin changed', async () => {
    await asBrowser(admin);
    await db.query(update, [cashier, 'cashier', false]);
    await db.query(
      "SELECT update_team_member(p_user_id=>$1,p_role=>'manager')",
      [cashier],
    );
    const member = 'SELECT role,active FROM user_profiles WHERE id=$1';
    expect((await db.query(member, [cashier])).rows).toEqual([
      { role: 'manager', active: false },
    ]);
    await db.query('SELECT update_team_member(p_user_id=>$1,p_active=>true)', [
      cashier,
    ]);
    expect((await db.query(member, [cashier])).rows).toEqual([
      { role: 'manager', active: true },
    ]);
  });

  it('leave somebody whose access is off with nothing', async () => {
    const stock = await product();
    await asBrowser(admin);
    await db.query(update, [cashier, 'cashier', false]);
    await actAs(cashier);
    for (const name of [...tables, 'organizations'])
      expect(await scalar(`SELECT count(*)::int FROM ${name}`), name).toBe(0);
    await fails(sell, cart(stock), /Not authorized/);
    await actAs(admin);
    await db.query(update, [cashier, 'cashier', true]);
    await actAs(cashier);
    await db.query(sell, cart(stock));
  });
});
