import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  rpc: vi.fn(),
  profile: vi.fn(),
}));
vi.mock('@/lib/server-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server-auth')>()),
  serviceClient: () => ({
    auth: {
      admin: { createUser: mocks.createUser, deleteUser: mocks.deleteUser },
    },
    rpc: mocks.rpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.profile }) }),
    }),
  }),
}));
import { POST } from '@/app/api/register/route';

const form = {
  organization: 'Ada Stores',
  full_name: 'Ada',
  email: 'ada@shop.ng',
  password: 'long-enough',
  pin: '1234',
};
const register = (change = {}) =>
  POST(
    new Request('http://shop.test/api/register', {
      method: 'POST',
      body: JSON.stringify({ ...form, ...change }),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createUser.mockResolvedValue({
    data: { user: { id: 'u1' } },
    error: null,
  });
  mocks.deleteUser.mockResolvedValue({ error: null });
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.profile.mockResolvedValue({ data: null, error: null });
});

it('creates the account and its organization without storing the plain PIN', async () => {
  expect((await register()).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('register_organization', {
    p_user_id: 'u1',
    p_name: 'Ada Stores',
    p_full_name: 'Ada',
    p_pin_hash: expect.stringMatching(/^\$2/),
  });
});

it.each([
  ['organization', ' '],
  ['organization', 'a'.repeat(81)],
  ['full_name', ''],
  ['email', 'ada'],
  ['password', 'short'],
  ['pin', '12a4'],
])('refuses a wrong %s before it creates anything', async (field, value) => {
  expect((await register({ [field]: value })).status).toBe(400);
  expect(mocks.createUser).not.toHaveBeenCalled();
});

it('removes the account when the database refuses the organization', async () => {
  mocks.rpc.mockResolvedValue({
    error: { code: 'P0001', message: 'Too many new organizations right now.' },
  });
  const response = await register();
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain('Too many');
  expect(mocks.deleteUser).toHaveBeenCalledWith('u1');
});

it('asks the database again when its answer was lost', async () => {
  mocks.rpc.mockResolvedValueOnce({
    error: { code: '', message: 'fetch failed' },
  });
  expect((await register()).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});

it('succeeds when the lost answer was a success', async () => {
  mocks.rpc
    .mockResolvedValueOnce({ error: { code: '', message: 'fetch failed' } })
    .mockResolvedValueOnce({
      error: { code: 'P0001', message: 'This account already belongs' },
    });
  mocks.profile.mockResolvedValue({ data: { id: 'u1' }, error: null });
  expect((await register()).status).toBe(200);
  expect(mocks.deleteUser).not.toHaveBeenCalled();
});

it('never removes the account while a lost request can still finish', async () => {
  mocks.rpc
    .mockResolvedValueOnce({ error: { code: '', message: 'fetch failed' } })
    .mockResolvedValueOnce({
      error: { code: '57014', message: 'canceling statement' },
    });
  const response = await register();
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain('Try to sign in');
  expect(mocks.deleteUser).not.toHaveBeenCalled();
});

it.each(['08007', '40003', '57014'])(
  'asks again after error %s, because the organization may exist',
  async (code) => {
    mocks.rpc.mockResolvedValueOnce({ error: { code, message: 'unknown' } });
    expect((await register()).status).toBe(200);
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  },
);

it('keeps an account that already exists', async () => {
  mocks.createUser.mockResolvedValue({
    data: { user: null },
    error: { message: 'A user with this email address already exists' },
  });
  expect((await register()).status).toBe(400);
  expect(mocks.deleteUser).not.toHaveBeenCalled();
});
