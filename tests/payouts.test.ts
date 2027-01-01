import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock('@/lib/server-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server-auth')>()),
  requireStaff: async () => ({
    db: { from: mocks.from, rpc: mocks.rpc },
    user: { id: 'u1' },
    profile: { pin_hash: 'hash', organization_id: 'org1' },
  }),
  verifyManagerPin: async () => undefined,
}));
import { POST as payVendor } from '@/app/api/paystack/vendor-transfer/route';
import { POST as approve } from '@/app/api/approvals/route';

const rows: Record<string, object> = {
  organizations: { id: 'org1', online_payments: true },
  restock_orders: {
    id: 'o1',
    vendor_id: 'v1',
    product_name: 'Vinyl tiles',
    total_amount: 500,
    payment_status: 'pending',
    paystack_reference: null,
  },
  vendors: { id: 'v1', bank_code: '058', account_number: '0123456789' },
  approval_requests: {
    id: 'a1',
    amount: 500,
    bank_code: '058',
    account_number: '0123456789',
    account_name: 'Ada',
    description: 'Fuel',
    payment_status: 'pending',
  },
};
let transfer: () => Promise<Response>;
let lookup: () => Promise<Response>;
const sent = (change = {}) =>
  Response.json({
    status: true,
    data: {
      status: 'success',
      reference: 'ref_1',
      amount: 50000,
      currency: 'NGN',
      ...change,
    },
  });
const refused = (message: string, status = 400) =>
  Response.json({ status: false, message }, { status });
const released = {
  p_reference: 'ref_1',
  p_status: 'failed',
  p_amount: 500,
};
const routes = [
  ['vendor payout', payVendor, { restock_order_id: 'o1' }],
  [
    'approved payout',
    approve,
    { id: 'a1', approve: true, payout: true, pin: '1234' },
  ],
] as const;
const post = (route: (request: Request) => Promise<Response>, body: object) =>
  route(
    new Request('http://localhost', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'test-secret');
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.from.mockImplementation((name: string) => ({
    select() {
      return this;
    },
    eq() {
      return this;
    },
    single: async () => ({ data: rows[name], error: null }),
  }));
  rows.organizations = { id: 'org1', online_payments: true };
  mocks.rpc.mockResolvedValue({ data: 'ref_1', error: null });
  lookup = async () => refused('Transfer not found', 404);
  mocks.fetch.mockImplementation(async (url: string) => {
    if (url.endsWith('/transfer')) return transfer();
    if (url.includes('/transfer/verify/')) return lookup();
    return Response.json({
      status: true,
      data: { account_name: 'Ada', recipient_code: 'RCP_1' },
    });
  });
});

it.each(routes)(
  'returns the money and says why when Paystack refuses a %s',
  async (_, route, body) => {
    transfer = async () => refused('Your balance is not enough');
    const response = await post(route, body);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain(
      'Your balance is not enough',
    );
    expect(mocks.rpc).toHaveBeenCalledWith('reconcile_payout', released);
  },
);

it.each(routes)(
  'keeps the money reserved when the answer for a %s never arrives',
  async (_, route, body) => {
    for (const answer of [
      async () => Response.json({ message: 'Bad gateway' }, { status: 502 }),
      async () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      transfer = answer;
      expect((await post(route, body)).status).toBeGreaterThanOrEqual(500);
    }
    expect(mocks.rpc).not.toHaveBeenCalledWith(
      'reconcile_payout',
      expect.anything(),
    );
  },
);

it.each(routes)(
  'keeps the money reserved when a refused %s may still exist at Paystack',
  async (_, route, body) => {
    transfer = async () => refused('Duplicate transfer reference');
    lookup = async () => sent({ status: 'pending' });
    expect((await post(route, body)).status).toBe(200);
    for (const answer of [
      () => refused('Could not check the transfer'),
      () => Response.json({ status: true }),
      () => Response.json({ status: true, data: null }),
    ]) {
      lookup = async () => answer();
      expect((await post(route, body)).status).toBeGreaterThanOrEqual(500);
    }
    expect(mocks.rpc).not.toHaveBeenCalledWith('reconcile_payout', released);
  },
);

it.each(routes)(
  'ignores an answer that does not match a %s',
  async (_, route, body) => {
    for (const wrong of [{ reference: 'ref_2' }, { amount: undefined }]) {
      transfer = async () => sent({ status: 'failed', ...wrong });
      expect((await post(route, body)).status).toBe(400);
    }
    expect(mocks.rpc).not.toHaveBeenCalledWith(
      'reconcile_payout',
      expect.anything(),
    );
    transfer = async () => sent({ status: 'failed', amount: 100 });
    await post(route, body);
    expect(mocks.rpc).toHaveBeenLastCalledWith('reconcile_payout', {
      ...released,
      p_amount: 1,
    });
  },
);

it.each(['abandoned', 'blocked', 'rejected'])(
  'returns the money when a payout ends as %s',
  async (status) => {
    transfer = async () => sent({ status });
    await post(payVendor, { restock_order_id: 'o1' });
    expect(mocks.rpc).toHaveBeenLastCalledWith('reconcile_payout', released);
  },
);

it.each(routes)(
  'sends no %s for an organization without online payments',
  async (_, route, body) => {
    rows.organizations = { id: 'org1', online_payments: false };
    const response = await post(route, body);
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe(
      'Online payments are not set up for your organization',
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  },
);
