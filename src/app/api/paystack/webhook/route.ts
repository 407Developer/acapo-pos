import {
  verifyWebhookSignature,
  parseCreditReference,
  paysCredit,
  verifyTransaction,
  verifyTransfer,
} from '@/lib/paystack';
import { settlePayout } from '@/lib/payout';
import { serviceClient, errorResponse } from '@/lib/server-auth';
export const runtime = 'nodejs';

async function payoutOrganization(reference: string) {
  const db = serviceClient();
  for (const table of ['restock_orders', 'approval_requests']) {
    const { data, error } = await db
      .from(table)
      .select('organization_id')
      .eq('paystack_reference', reference)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data.organization_id;
  }
}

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
    if (event.event === 'charge.success') {
      const creditId = parseCreditReference(reference);
      if (creditId) {
        const verified = await verifyTransaction(reference);
        if (!paysCredit(verified, reference, creditId))
          return Response.json(
            { error: 'Charge verification mismatch' },
            { status: 400 },
          );
        const { data: sale, error: saleError } = await serviceClient()
          .from('credit_sales')
          .select('organization_id')
          .eq('id', creditId)
          .single();
        if (saleError) throw new Error(saleError.message);
        const { error } = await serviceClient(sale.organization_id).rpc(
          'record_credit_payment',
          {
            p_credit_sale_id: creditId,
            p_amount: verified.amount / 100,
            p_reference: reference,
          },
        );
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
      const organizationId = await payoutOrganization(reference);
      if (organizationId)
        await settlePayout(
          serviceClient(organizationId),
          reference,
          await verifyTransfer(reference),
        );
    }
    return Response.json({ received: true });
  } catch (error) {
    return errorResponse(error);
  }
}
