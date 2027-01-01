// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { forgetSavedData, offlineFetch } from '@/lib/offline';
import { verifyBrowserSession } from '@/lib/session';
import { memoryCaches } from './helpers/caches';

const token = (user: string) => `h.${btoa(JSON.stringify({ sub: user }))}.s`;
const server = vi.fn<typeof fetch>();
const api = offlineFetch('session');
const ask = (
  path: string,
  { user = 'ada', ...init }: RequestInit & { user?: string } = {},
) =>
  api(`https://db.test${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token(user)}` },
  });
const answer = (body: unknown) => async () => Response.json(body);
const noInternet = async () => {
  throw new TypeError('Failed to fetch');
};

beforeEach(() => {
  vi.stubGlobal('caches', memoryCaches());
  vi.stubGlobal('fetch', server);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

async function readOnce() {
  server.mockImplementation(answer(['rice']));
  await ask('/rest/v1/products');
  await new Promise((resolve) => setTimeout(resolve));
  server.mockImplementation(noInternet);
}

it('shows the last saved answer without internet, and a new one when it returns', async () => {
  await readOnce();
  expect(await (await ask('/rest/v1/products')).json()).toEqual(['rice']);
  await expect(ask('/rest/v1/vendors')).rejects.toMatchObject({
    name: 'No internet',
  });
  server.mockImplementation(answer(['oil']));
  expect(await (await ask('/rest/v1/products')).json()).toEqual(['oil']);
});

it('never shows the saved data of another user, or any after sign out', async () => {
  await readOnce();
  await expect(ask('/rest/v1/products', { user: 'bola' })).rejects.toThrow();
  await forgetSavedData();
  await expect(ask('/rest/v1/products')).rejects.toThrow();
});

it('never answers a change from saved data', async () => {
  server.mockImplementation(answer('done'));
  const change = { method: 'POST', body: '{}' };
  await ask('/rest/v1/rpc/process_checkout_cart', change);
  await ask('/rest/v1/expenses', change);
  server.mockImplementation(noInternet);
  await expect(
    ask('/rest/v1/rpc/process_checkout_cart', change),
  ).rejects.toThrow();
  await expect(ask('/rest/v1/expenses', change)).rejects.toThrow();
});

it('does not save a refused answer', async () => {
  await readOnce();
  server.mockImplementation(async () =>
    Response.json({ message: 'No' }, { status: 403 }),
  );
  expect((await ask('/rest/v1/products')).status).toBe(403);
  server.mockImplementation(noInternet);
  expect(await (await ask('/rest/v1/products')).json()).toEqual(['rice']);
});

it('keeps the user signed in when the session cannot be renewed without internet', async () => {
  const renew = () =>
    api('https://db.test/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
    });
  localStorage.setItem(
    'session',
    JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_in: 1 }),
  );
  server.mockImplementation(noInternet);
  expect(await (await renew()).json()).toMatchObject({
    access_token: 'a',
    refresh_token: 'r',
    expires_in: 95,
  });
  server.mockImplementation(async () =>
    Response.json({ code: 'refresh_token_not_found' }, { status: 400 }),
  );
  expect((await renew()).status).toBe(400);
});

it('keeps the account readable when only the renewal of an expired session fails', async () => {
  const user = { id: 'ada' };
  const fresh = `${token('ada')}-new`;
  const saveSession = (expires_at: number) =>
    localStorage.setItem(
      'session',
      JSON.stringify({
        access_token: token('ada'),
        refresh_token: 'r',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at,
        user,
      }),
    );
  const now = Math.floor(Date.now() / 1000);
  let renewal = noInternet as typeof fetch;
  let expired = false;
  server.mockImplementation(async (input, init) => {
    if (String(input).includes('grant_type=refresh_token'))
      return renewal(input);
    const sent = new Headers(init?.headers).get('Authorization');
    if (expired && sent !== `Bearer ${fresh}`)
      return Response.json({ code: 'bad_jwt' }, { status: 403 });
    return Response.json(String(input).includes('/user') ? user : ['rice']);
  });
  const open = () =>
    createClient('https://db.test', 'key', {
      auth: { storageKey: 'session', autoRefreshToken: false },
      global: { fetch: api },
    });

  saveSession(now + 3600);
  const before = open();
  expect(await verifyBrowserSession(before.auth)).toBe(true);
  await before.from('products').select();

  expired = true;
  saveSession(now - 60);
  const after = open();
  expect(await verifyBrowserSession(after.auth)).toBe(true);
  expect((await after.from('products').select()).data).toEqual(['rice']);

  renewal = async () =>
    Response.json({
      access_token: fresh,
      refresh_token: 'r2',
      token_type: 'bearer',
      expires_in: 3600,
      user,
    });
  await after.auth.refreshSession();
  expect((await after.from('vendors').select()).data).toEqual(['rice']);
});

it('can still open the account after many searches', async () => {
  server.mockImplementation(answer({ id: 'ada' }));
  await ask('/auth/v1/user');
  for (let search = 0; search < 301; search++)
    await ask('/rest/v1/rpc/list_customers', {
      method: 'POST',
      body: `{"p_search":"${search}"}`,
    });
  await new Promise((resolve) => setTimeout(resolve));
  server.mockImplementation(noInternet);
  expect(await (await ask('/auth/v1/user')).json()).toEqual({ id: 'ada' });
  await expect(
    ask('/rest/v1/rpc/list_customers', {
      method: 'POST',
      body: '{"p_search":"0"}',
    }),
  ).rejects.toThrow();
});

it('shows the last saved copy of a daily view after the day has changed', async () => {
  const daily = (day: number) =>
    ask('/rest/v1/rpc/get_report_summary', {
      method: 'POST',
      body: `{"p_from":"2026-12-${day}"}`,
      headers: { 'saved-as': 'today' },
    });
  server.mockImplementation(answer({ revenue: 10 }));
  await daily(30);
  expect(
    new Headers(server.mock.lastCall![1]?.headers).get('saved-as'),
  ).toBeNull();
  await new Promise((resolve) => setTimeout(resolve));
  server.mockImplementation(noInternet);
  expect(await (await daily(31)).json()).toEqual({ revenue: 10 });
});
