import {
  initiateTransfer,
  PaystackRefusal,
  verifyTransfer,
} from '@/lib/paystack';
import { ApiError, type serviceClient } from '@/lib/server-auth';

type Database = ReturnType<typeof serviceClient>;
type Transfer = Awaited<ReturnType<typeof verifyTransfer>>;

const neverSent = ['abandoned', 'blocked', 'rejected'];

async function reconcile(
  db: Database,
  reference: string,
  status: string,
  amount: number,
) {
  const { error } = await db.rpc('reconcile_payout', {
    p_reference: reference,
    p_status: status,
    p_amount: amount,
  });
  if (error) throw new Error(error.message);
}

export async function settlePayout(
  db: Database,
  reference: string,
  transfer: Transfer,
) {
  if (
    transfer.currency !== 'NGN' ||
    transfer.reference !== reference ||
    !transfer.status ||
    !Number.isSafeInteger(transfer.amount) ||
    transfer.amount <= 0
  )
    throw new ApiError('Transfer verification mismatch');
  const status = neverSent.includes(transfer.status)
    ? 'failed'
    : transfer.status;
  await reconcile(db, reference, status, transfer.amount / 100);
  return { ...transfer, status };
}

export async function sendPayout(
  db: Database,
  payout: {
    reference: string;
    amount: number;
    recipient: string;
    reason: string;
  },
) {
  const { reference, amount, recipient, reason } = payout;
  let transfer: Transfer;
  try {
    transfer = await initiateTransfer({
      amountKobo: Math.round(amount * 100),
      recipient,
      reference,
      reason,
    });
  } catch (refusal) {
    if (!(refusal instanceof PaystackRefusal)) throw refusal;
    try {
      transfer = await verifyTransfer(reference);
    } catch (error) {
      if (!(
        error instanceof PaystackRefusal && /not found/i.test(error.message)
      ))
        throw error;
      await reconcile(db, reference, 'failed', amount);
      throw new ApiError(
        `Paystack refused the payment: ${refusal.message}. No money was sent.`,
      );
    }
  }
  return settlePayout(db, reference, transfer);
}
