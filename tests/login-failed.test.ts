import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  tasks: [] as (() => unknown)[],
}));
vi.mock('next/server', () => ({
  after: (task: () => unknown) => mocks.tasks.push(task),
}));
vi.mock('@/lib/server-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server-auth')>()),
  serviceClient: () => ({
    rpc: mocks.rpc,
    auth: { signInWithPassword: mocks.signIn, signOut: mocks.signOut },
  }),
}));
import { POST } from '@/app/api/login-failed/route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tasks.length = 0;
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.signIn.mockResolvedValue({ error: { code: 'invalid_credentials' } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const attempt = { email: 'ada@shop.ng', password: 'secret-guess' };
async function report(body: string) {
  const response = await POST(
    new Request('http://shop.test', { method: 'POST', body }),
  );
  expect(response.status).toBe(204);
  expect(mocks.signIn).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
  for (const task of mocks.tasks) await task();
}

it('records a password that the sign-in service refuses', async () => {
  await report(JSON.stringify(attempt));
  expect(mocks.signIn).toHaveBeenCalledWith(attempt);
  expect(mocks.rpc).toHaveBeenCalledWith('record_failed_login', {
    p_email: 'ada@shop.ng',
  });
});

it('records nothing for a password that is right', async () => {
  mocks.signIn.mockResolvedValue({ error: null });
  await report(JSON.stringify(attempt));
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
});

it('records nothing when the password could not be checked', async () => {
  mocks.signIn.mockResolvedValue({
    error: { code: 'over_request_rate_limit' },
  });
  await report(JSON.stringify(attempt));
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each(['not json', '{"email":"ada@shop.ng"}', '{"password":"x"}'])(
  'records nothing without an email and a password: %s',
  async (body) => {
    await report(body);
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  },
);

it('answers the same when the record cannot be written', async () => {
  mocks.rpc.mockResolvedValue({ error: { message: 'audit write failed' } });
  await report(JSON.stringify(attempt));
  expect(console.error).toHaveBeenCalledOnce();
});
