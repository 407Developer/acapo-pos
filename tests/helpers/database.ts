import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';

export const admin = '00000000-0000-4000-8000-000000000001';
export const cashier = '00000000-0000-4000-8000-000000000002';
export const manager = '00000000-0000-4000-8000-000000000003';
export const firstMigrations = ['base', '', 'auth', 'credit', 'restock'];
export const currentMigrations = [
  'v2',
  'v3',
  'v4',
  'v5',
  'v6',
  'v7',
  'v8',
  'v9',
  'v10',
];
export let db: PGlite;

export function migrationSql(name: string) {
  return readFileSync(`supabase-migration${name && `-${name}`}.sql`, 'utf8');
}

export async function rerunCurrentMigrations() {
  for (const name of currentMigrations) {
    await db.exec(
      migrationSql(name)
        .replace(/^BEGIN;$/m, '')
        .replace(/^COMMIT;$/m, ''),
    );
  }
}

export async function scalar<T = string>(sql: string, params: unknown[] = []) {
  const r = await db.query<Record<string, T>>(sql, params);
  return Object.values(r.rows[0])[0];
}

export async function fails(
  sql: string,
  params: unknown[] = [],
  pattern?: RegExp,
) {
  await db.exec('SAVEPOINT expected_failure');
  try {
    await expect(db.query(sql, params)).rejects.toThrow(pattern);
  } finally {
    await db.exec(
      'ROLLBACK TO SAVEPOINT expected_failure; RELEASE SAVEPOINT expected_failure',
    );
  }
}

export async function actAs(userId: string) {
  await db.exec(
    `SET LOCAL "request.jwt.claim.sub"='${userId}'; SET LOCAL "request.jwt.claim.role"='authenticated'`,
  );
}

export async function actAsServer(organizationId?: string) {
  organizationId ??= await scalar(
    "SELECT id FROM organizations WHERE name='Jobon Ltd'",
  );
  await db.query(
    `SELECT set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub','',true),
      set_config('request.headers',$1,true)`,
    [JSON.stringify({ 'x-organization-id': organizationId })],
  );
}

export async function product(stock = 10, cost = 60, sell = 100) {
  return scalar(
    "INSERT INTO products(name,sku,cost_price,sell_price,stock_quantity) VALUES('Rice',gen_random_uuid()::text,$1,$2,$3) RETURNING id",
    [cost, sell, stock],
  );
}

export async function customer(name = 'Ada', email: string | null = null) {
  return scalar('SELECT save_customer(NULL,$1,NULL,$2)', [name, email]);
}

export async function creditSale(
  items: [productId: string, quantity: number][],
  customerId?: string,
  due: string | null = null,
) {
  return scalar(
    `SELECT record_credit_sale($1,$2,${due ?? 'NULL'},'Call first')`,
    [
      JSON.stringify(
        items.map(([product_id, quantity]) => ({ product_id, quantity })),
      ),
      customerId ?? (await customer()),
    ],
  );
}

export async function emptyDatabase() {
  const fresh = new PGlite();
  await fresh.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth; CREATE TABLE auth.users(id UUID PRIMARY KEY, email TEXT, last_sign_in_at TIMESTAMPTZ);
      CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role') $$;
      GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;`);
  return fresh;
}

export function setupDatabase(afterV2 = '') {
  beforeAll(async () => {
    db = await emptyDatabase();
    await db.exec(
      `INSERT INTO auth.users VALUES('${admin}'),('${cashier}'),('${manager}')`,
    );
    for (const name of firstMigrations) {
      await db.exec(migrationSql(name));
    }
    await db.exec(`INSERT INTO user_profiles(id,full_name,role,pin_hash) VALUES('${admin}','Admin','admin','redacted'),('${cashier}','Cashier','cashier','redacted'),('${manager}','Manager','manager','redacted');
      UPDATE accounts SET balance=10000;
      INSERT INTO products(id,name,sku,cost_price,sell_price,stock_quantity) VALUES('00000000-0000-4000-8000-000000000010','Legacy','legacy',30,50,5);
      INSERT INTO transactions(id,customer_name) VALUES('00000000-0000-4000-8000-000000000020','Legacy buyer');
      INSERT INTO transaction_items(transaction_id,product_name,quantity,unit_price) VALUES('00000000-0000-4000-8000-000000000020','Legacy',2,50);
      INSERT INTO restock_orders(product_name,quantity,unit_cost,total_amount,borrowed_from_acc2b) VALUES('Legacy',2,30,60,10);
      INSERT INTO credit_sales(customer_name,customer_email,product_name,quantity,unit_price,cost_price,total_amount) VALUES
        ('Bisi',NULL,'Legacy',2,50,30,100),('bisi ','Bisi@Example.com','Legacy',1,50,30,50),
        ('Chidi','c1@example.com','Legacy',1,50,30,50),('Chidi','c2@example.com','Legacy',1,50,30,50),('Chidi',NULL,'Legacy',1,50,30,50);`);
    for (const name of currentMigrations) {
      await db.exec(migrationSql(name));
      if (name === 'v2') await db.exec(afterV2);
    }
  });
  afterAll(async () => {
    await db?.close();
  });
  beforeEach(async () => {
    await db.exec(
      `BEGIN; SET LOCAL "request.jwt.claim.sub"='${admin}'; SET LOCAL "request.jwt.claim.role"='authenticated';`,
    );
  });
  afterEach(async () => {
    await db.exec('ROLLBACK');
  });
}
