import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  tasks: [] as (() => unknown)[],
}));
vi.mock('next/server', () => ({
  after: (task: () => unknown) => mocks.tasks.push(task),
}));
vi.mock('@/lib/server-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server-auth')>()),
  serviceClient: () => ({ rpc: mocks.rpc }),
}));
import { POST } from '@/app/api/login-failed/route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tasks.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const report = (body: string) =>
  POST(new Request('http://shop.test', { method: 'POST', body }));

it('records the reported email', async () => {
  mocks.rpc.mockResolvedValue({ error: null });
  const response = await report('{"email":"ada@shop.ng"}');
  for (const task of mocks.tasks) await task();
  expect(response.status).toBe(204);
  expect(mocks.rpc).toHaveBeenCalledWith('record_failed_login', {
    p_email: 'ada@shop.ng',
  });
});

it('gives the same answer before the database does, whatever happens there', async () => {
  mocks.rpc.mockResolvedValue({ error: { message: 'audit write failed' } });
  const response = await report('{"email":"ada@shop.ng"}');
  expect(response.status).toBe(204);
  expect(mocks.rpc).not.toHaveBeenCalled();
  for (const task of mocks.tasks) await task();
  expect(console.error).toHaveBeenCalledOnce();
});

it('accepts a broken report without an error', async () => {
  mocks.rpc.mockResolvedValue({ error: null });
  expect((await report('not json')).status).toBe(204);
});
