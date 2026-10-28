import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  paystackConfigured,
  initializeTransaction,
  creditReference,
} from '@/lib/paystack';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!paystackConfigured()) {
    return NextResponse.json({ error: 'Paystack is not configured' }, { status: 500 });
  }

  const { credit_sale_id, email, callback_url } = await request.json();

  if (!credit_sale_id) {
    return NextResponse.json({ error: 'credit_sale_id is required' }, { status: 400 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const { data: sale, error: saleError } = await supabase
    .from('credit_sales')
    .select('id, customer_name, customer_email, total_amount, status')
    .eq('id', credit_sale_id)
    .maybeSingle();

  if (saleError || !sale) {
    return NextResponse.json({ error: 'Credit sale not found' }, { status: 404 });
  }

  if (sale.status !== 'outstanding') {
    return NextResponse.json({ error: 'This credit sale is already resolved' }, { status: 400 });
  }

  const payerEmail =
    email || sale.customer_email || `debtor+${credit_sale_id}@jobon.ng`;

  try {
    const tx = await initializeTransaction({
      email: payerEmail,
      amountKobo: Math.round(Number(sale.total_amount) * 100),
      reference: creditReference(credit_sale_id),
      callbackUrl: callback_url,
      metadata: {
        credit_sale_id,
        customer_name: sale.customer_name,
      },
    });

    return NextResponse.json({
      authorization_url: tx.authorization_url,
      reference: tx.reference,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not create payment link';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
