import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  signature: vi.fn(),
  verify: vi.fn(),
  verifyTransfer: vi.fn(),
  rpc: vi.fn(),
  serviceClient: vi.fn(),
}));
vi.mock('@/lib/paystack', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/paystack')>()),
  verifyWebhookSignature: mocks.signature,
  verifyTransaction: mocks.verify,
  verifyTransfer: mocks.verifyTransfer,
  parseCreditReference: () => '00000000-0000-4000-8000-000000000001',
}));
vi.mock('@/lib/server-auth', () => ({
  serviceClient: mocks.serviceClient,
  errorResponse: (e: Error) =>
    Response.json({ error: e.message }, { status: 500 }),
}));
import { POST } from '@/app/api/paystack/webhook/route';
const id = '00000000-0000-4000-8000-000000000001';
const request = (event = 'charge.success') =>
  new Request('http://localhost/api/paystack/webhook', {
    method: 'POST',
    body: JSON.stringify({ event, data: { reference: 'fixture' } }),
  });
let rows: Record<string, { organization_id: string }>;
beforeEach(() => {
  vi.clearAllMocks();
  rows = {
    credit_sales: { organization_id: 'org1' },
    approval_requests: { organization_id: 'org2' },
  };
  mocks.serviceClient.mockImplementation(() => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      const result = async () => ({ data: rows[table] ?? null, error: null });
      const query = {
        select: () => query,
        eq: () => query,
        single: result,
        maybeSingle: result,
      };
      return query;
    },
  }));
  mocks.signature.mockReturnValue(true);
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.verify.mockResolvedValue({
    status: 'success',
    currency: 'NGN',
    amount: 2500,
    reference: 'fixture',
    metadata: { credit_sale_id: id },
  });
});
it('rejects unsigned webhooks before reaching the database', async () => {
  mocks.signature.mockReturnValue(false);
  expect((await POST(request())).status).toBe(401);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('records verified partial receipts with the reference as idempotency key', async () => {
  expect((await POST(request())).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('record_credit_payment', {
    p_credit_sale_id: id,
    p_amount: 25,
    p_reference: 'fixture',
  });
  expect(mocks.serviceClient).toHaveBeenLastCalledWith('org1');
});
it('rejects wrong currency and credit metadata', async () => {
  mocks.verify.mockResolvedValue({
    status: 'success',
    currency: 'USD',
    reference: 'fixture',
    metadata: { credit_sale_id: id },
  });
  expect((await POST(request())).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('returns a retryable error when database settlement fails', async () => {
  mocks.rpc.mockResolvedValue({ error: { message: 'Database unavailable' } });
  expect((await POST(request())).status).toBe(500);
});
it('reconciles verified payout reversals', async () => {
  mocks.verifyTransfer.mockResolvedValue({
    reference: 'fixture',
    currency: 'NGN',
    status: 'reversed',
    amount: 15000,
  });
  expect((await POST(request('transfer.reversed'))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('reconcile_payout', {
    p_reference: 'fixture',
    p_status: 'reversed',
    p_amount: 150,
  });
  expect(mocks.serviceClient).toHaveBeenLastCalledWith('org2');
});
it('leaves a payout that no organization made alone', async () => {
  rows = {};
  expect((await POST(request('transfer.success'))).status).toBe(200);
  expect(mocks.verifyTransfer).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
