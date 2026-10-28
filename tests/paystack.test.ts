import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  creditReference,
  parseCreditReference,
  verifyWebhookSignature,
  initiateTransfer,
} from '@/lib/paystack';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe('Paystack boundary', () => {
  it('verifies exact webhook bytes and rejects forged or malformed signatures', () => {
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'test-secret');
    const body = JSON.stringify({ event: 'charge.success' });
    const signature = createHmac('sha512', 'test-secret')
      .update(body)
      .digest('hex');
    expect(verifyWebhookSignature(body, signature)).toBe(true);
    expect(verifyWebhookSignature(body + ' ', signature)).toBe(false);
    expect(verifyWebhookSignature(body, 'short')).toBe(false);
    expect(verifyWebhookSignature(body, null)).toBe(false);
  });
  it('creates unique payment references and validates credit identities', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const first = creditReference(id);
    expect(parseCreditReference(first)).toBe(id);
    expect(creditReference(id)).not.toBe(first);
    expect(parseCreditReference('credit_invalid_123')).toBe(null);
    expect(parseCreditReference(`restock_${id}_123`)).toBe(null);
  });
  it('uses the supplied reference and integer kobo amount for payouts', async () => {
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'test-secret');
    const mockFetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({
          status: true,
          data: { status: 'pending', reference: 'unique-reference' },
        }),
      );
    vi.stubGlobal('fetch', mockFetch);
    await initiateTransfer({
      amountKobo: 12345,
      recipient: 'RCP_fixture',
      reference: 'unique-reference',
    });
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({
      amount: 12345,
      reference: 'unique-reference',
      source: 'balance',
    });
  });
});
