// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PaymentCompletePage from '@/app/payment-complete/page';

const creditSaleId = '00000000-0000-4000-8000-000000000040';
const reference = `credit_${creditSaleId}_abc`;
const paystack = vi.fn();

beforeEach(() => {
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test');
  vi.stubGlobal('fetch', paystack);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  paystack.mockReset();
});

async function open(query: Record<string, string>) {
  render(
    await PaymentCompletePage({
      params: Promise.resolve({}),
      searchParams: Promise.resolve(query),
    }),
  );
  return screen.getByRole('heading').textContent;
}

function paystackSays(status: string, changes = {}) {
  paystack.mockResolvedValue(
    Response.json({
      status: true,
      data: {
        status,
        amount: 250050,
        currency: 'NGN',
        reference,
        metadata: { credit_sale_id: creditSaleId },
        ...changes,
      },
    }),
  );
}

it('thanks the customer only after Paystack confirms the payment', async () => {
  paystackSays('success');
  expect(await open({ reference })).toBe('Payment received');
  expect(screen.getByText(/₦2,500.50/)).toBeInTheDocument();
});

it.each([
  ['abandoned', 'Payment not completed'],
  ['pending', 'We are confirming your payment'],
])('shows a %s payment as not received', async (status, heading) => {
  paystackSays(status);
  expect(await open({ reference })).toBe(heading);
});

it.each([
  ['another currency', { currency: 'USD' }],
  ['another payment', { reference: 'credit_other' }],
  ['another credit sale', { metadata: { credit_sale_id: 'other' } }],
])('does not confirm a payment for %s', async (_, changes) => {
  paystackSays('success', changes);
  expect(await open({ reference })).toBe('We are confirming your payment');
});

it('tells the customer not to pay again when Paystack cannot be reached', async () => {
  paystack.mockRejectedValue(new Error('offline'));
  expect(await open({ reference })).toBe('We are confirming your payment');
  expect(screen.getByText(/Do not pay again/)).toBeInTheDocument();
});

it('does not look up references that are not credit payments', async () => {
  expect(await open({ reference: 'payout_123' })).toBe(
    'We could not find this payment',
  );
  expect(paystack).not.toHaveBeenCalled();
});
