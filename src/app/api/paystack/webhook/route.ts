import {
  verifyWebhookSignature,
  parseCreditReference,
  verifyTransaction,
  verifyTransfer,
} from '@/lib/paystack';
import { serviceClient, errorResponse } from '@/lib/server-auth';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  const rawBody = await request.text();
  if (
    !verifyWebhookSignature(
      rawBody,
      request.headers.get('x-paystack-signature'),
    )
  )
    return Response.json({ error: 'Invalid signature' }, { status: 401 });
  let event: { event: string; data?: { reference?: string } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  try {
    const reference = event.data?.reference;
    if (!reference) return Response.json({ received: true });
    const db = serviceClient();
    if (event.event === 'charge.success') {
      const creditId = parseCreditReference(reference);
      if (creditId) {
        const verified = await verifyTransaction(reference);
        if (
          verified.status !== 'success' ||
          verified.currency !== 'NGN' ||
          verified.reference !== reference ||
          verified.metadata?.credit_sale_id !== creditId
        )
          return Response.json(
            { error: 'Charge verification mismatch' },
            { status: 400 },
          );
        const { error } = await db.rpc('record_credit_payment', {
          p_credit_sale_id: creditId,
          p_amount: verified.amount / 100,
          p_reference: reference,
        });
        // Propagate failures so Paystack retries. Duplicates are idempotent in SQL;
        // overpayments remain visible for manual reconciliation, never swallowed.
        if (error) throw new Error(error.message);
      }
    }
    if (
      ['transfer.success', 'transfer.failed', 'transfer.reversed'].includes(
        event.event,
      )
    ) {
      const verified = await verifyTransfer(reference);
      if (verified.currency !== 'NGN' || verified.reference !== reference)
        return Response.json(
          { error: 'Transfer verification mismatch' },
          { status: 400 },
        );
      const { error } = await db.rpc('reconcile_payout', {
        p_reference: reference,
        p_status: verified.status,
        p_amount: verified.amount / 100,
      });
      if (error) throw new Error(error.message);
    }
    return Response.json({ received: true });
  } catch (error) {
    return errorResponse(error);
  }
}
