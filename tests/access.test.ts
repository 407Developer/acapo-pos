import { describe, expect, it } from 'vitest';
import { eventTitle, type AuditEvent } from '@/lib/audit';
import {
  actAs,
  admin,
  cashier,
  db,
  fails,
  manager,
  scalar,
  setupDatabase,
} from './helpers/database';

setupDatabase();

async function titles() {
  await actAs(manager);
  const { events } = await scalar<{ events: AuditEvent[] }>(
    "SELECT get_audit_events(now()-interval '1 day',now()+interval '1 day',NULL,'access')",
  );
  return events.map((event) => [event.actor_name, eventTitle(event)]);
}

async function count(action: string) {
  return Number(
    await scalar('SELECT count(*) FROM audit_trail WHERE action=$1', [action]),
  );
}

async function asServer() {
  await db.exec('SET LOCAL "request.jwt.claim.role"=\'service_role\'');
}

async function later() {
  await db.exec(
    "UPDATE audit_trail SET created_at=created_at-interval '20 minutes' WHERE table_name='access'",
  );
}

describe('sign-ins', () => {
  it('records each sign-in once and ignores other account changes', async () => {
    await db.query('UPDATE auth.users SET last_sign_in_at=now() WHERE id=$1', [
      cashier,
    ]);
    await db.query("UPDATE auth.users SET email='new@shop.ng' WHERE id=$1", [
      cashier,
    ]);
    expect(await titles()).toEqual([['Cashier', 'Signed in']]);
  });

  it('never stops a sign-in when the record cannot be saved', async () => {
    await db.exec('ALTER TABLE audit_trail RENAME TO audit_trail_away');
    await db.query('UPDATE auth.users SET last_sign_in_at=now() WHERE id=$1', [
      cashier,
    ]);
    expect(
      await scalar('SELECT last_sign_in_at FROM auth.users WHERE id=$1', [
        cashier,
      ]),
    ).toBeTruthy();
  });

  it('records wrong passwords for staff only, at most five in 15 minutes', async () => {
    await db.query("UPDATE auth.users SET email='ada@shop.ng' WHERE id=$1", [
      cashier,
    ]);
    await asServer();
    const attempt = (email: string) =>
      db.query('SELECT record_failed_login($1)', [email]);
    await attempt('stranger@shop.ng');
    expect(await count('LOGIN_FAILED')).toBe(0);
    for (let i = 0; i < 7; i++) await attempt(' Ada@Shop.ng');
    expect(await count('LOGIN_FAILED')).toBe(5);
    await later();
    await attempt('ada@shop.ng');
    expect(await count('LOGIN_FAILED')).toBe(6);
    expect(await titles()).toContainEqual([
      'Cashier',
      'Wrong password reported at login',
    ]);
  });

  it('does not let staff write these records', async () => {
    await actAs(admin);
    await db.exec('SET LOCAL ROLE authenticated');
    await fails(
      "SELECT app_log_access($1,'LOGIN')",
      [cashier],
      /permission denied/i,
    );
    await fails(
      "SELECT record_failed_login('ada@shop.ng')",
      [],
      /permission denied/i,
    );
  });
});

it('records one block when somebody passes the PIN limit', async () => {
  await asServer();
  const allowed = [];
  for (let i = 0; i < 8; i++)
    allowed.push(await scalar('SELECT consume_pin_attempt($1)', [manager]));
  expect(allowed.filter(Boolean)).toHaveLength(5);
  expect(await titles()).toEqual([
    ['Manager', 'Blocked for a while after too many PIN attempts'],
  ]);
});

it('keeps the PIN limit when the block cannot be recorded', async () => {
  await db.exec('ALTER TABLE audit_trail RENAME TO audit_trail_away');
  await asServer();
  const allowed = [];
  for (let i = 0; i < 7; i++)
    allowed.push(await scalar('SELECT consume_pin_attempt($1)', [manager]));
  expect(allowed.filter(Boolean)).toHaveLength(5);
  expect(
    await scalar('SELECT attempts FROM pin_attempts WHERE user_id=$1', [
      manager,
    ]),
  ).toBe(7);
});
