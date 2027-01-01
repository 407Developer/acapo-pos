import type { Metadata } from 'next';
import { formatNaira } from '@/lib/format';
import {
  parseCreditReference,
  paysCredit,
  verifyTransaction,
} from '@/lib/paystack';

export const metadata: Metadata = {
  title: 'Payment status — Jobon Ltd',
  robots: { index: false },
};

const failed = ['failed', 'abandoned', 'reversed'];

async function paymentStatus(reference: string | string[] | undefined) {
  const creditSaleId =
    typeof reference === 'string' && parseCreditReference(reference);
  if (typeof reference !== 'string' || !creditSaleId)
    return {
      heading: 'We could not find this payment',
      text: 'Open the payment link you were sent, or contact the shop.',
    };
  try {
    const payment = await verifyTransaction(reference);
    if (paysCredit(payment, reference, creditSaleId))
      return {
        heading: 'Payment received',
        text: `Thank you. We received ${formatNaira(payment.amount / 100)}. You can close this page.`,
        reference,
      };
    if (failed.includes(payment.status))
      return {
        heading: 'Payment not completed',
        text: 'This payment did not go through. If money left your account, contact the shop and give them the reference below.',
        reference,
      };
  } catch (error) {
    console.error('Could not verify payment', error);
  }
  return {
    heading: 'We are confirming your payment',
    text: 'Do not pay again. Refresh this page in a few minutes, or contact the shop and give them the reference below.',
    reference,
  };
}

export default async function PaymentCompletePage({
  searchParams,
}: PageProps<'/payment-complete'>) {
  const { heading, text, reference } = await paymentStatus(
    (await searchParams).reference,
  );
  return (
    <main className="min-h-dvh bg-gray-50 p-4 flex items-center justify-center">
      <div className="bg-surface rounded-xl shadow-md p-6 w-full max-w-md text-center space-y-3">
        <p className="text-sm font-medium text-gray-500">Jobon Ltd</p>
        <h1 className="text-2xl font-bold text-gray-900">{heading}</h1>
        <p className="text-gray-700">{text}</p>
        {reference && (
          <p className="text-xs text-gray-500 break-all">
            Reference: {reference}
          </p>
        )}
      </div>
    </main>
  );
}
