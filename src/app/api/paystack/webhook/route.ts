import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  verifyWebhookSignature,
  parseCreditReference,
  verifyTransaction,
} from '@/lib/paystack';

export const runtime = 'nodejs';

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

type PaystackEvent = {
  event: string;
  data: {
    reference?: string;
    amount?: number;
    status?: string;
    metadata?: { credit_sale_id?: string; customer_name?: string } | null;
  };
};

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get('x-paystack-signature');

  if (!verifyWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: PaystackEvent;
  try {
    event = JSON.parse(rawBody) as PaystackEvent;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  try {
    if (event.event === 'charge.success' && event.data.reference) {
      const reference = event.data.reference;
      const creditSaleId =
        event.data.metadata?.credit_sale_id ?? parseCreditReference(reference);

      if (creditSaleId) {
        const supabase = adminClient();

        const { data: sale } = await supabase
          .from('credit_sales')
          .select('id, status, total_amount')
          .eq('id', creditSaleId)
          .maybeSingle();

        if (sale && sale.status === 'outstanding') {
          const verified = await verifyTransaction(reference);
          const paidNaira = verified.amount / 100;

          if (
            verified.status === 'success' &&
            paidNaira >= Number(sale.total_amount) - 0.01
          ) {
            const { error } = await supabase.rpc('settle_credit_sale', {
              p_credit_sale_id: creditSaleId,
            });
            if (error) {
              console.error('settle_credit_sale failed:', error.message);
            }
          } else {
            console.warn(
              `Ignoring underpayment/unsuccessful charge for ${creditSaleId}: paid ${paidNaira}, status ${verified.status}`
            );
          }
        }
      }
    }

    if (
      event.event === 'transfer.success' ||
      event.event === 'transfer.failed'
    ) {
      console.log(`Paystack ${event.event} ref=${event.data.reference}`);
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error('Paystack webhook error:', err);
    return NextResponse.json({ received: true });
  }
}
