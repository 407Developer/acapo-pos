import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  paystackConfigured,
  createTransferRecipient,
  initiateTransfer,
} from '@/lib/paystack';

export const runtime = 'nodejs';

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

export async function POST(request: Request) {
  if (!paystackConfigured()) {
    return NextResponse.json({ error: 'Paystack is not configured' }, { status: 500 });
  }

  const { restock_order_id } = await request.json();
  if (!restock_order_id) {
    return NextResponse.json({ error: 'restock_order_id is required' }, { status: 400 });
  }

  const supabase = adminClient();

  const { data: order, error: orderError } = await supabase
    .from('restock_orders')
    .select('id, vendor_id, product_name, total_amount, payment_status')
    .eq('id', restock_order_id)
    .maybeSingle();

  if (orderError || !order) {
    return NextResponse.json({ error: 'Restock order not found' }, { status: 404 });
  }

  if (order.payment_status === 'paid') {
    return NextResponse.json({ error: 'This restock is already paid' }, { status: 400 });
  }

  if (!order.vendor_id) {
    return NextResponse.json({ error: 'This restock has no vendor attached' }, { status: 400 });
  }

  const { data: vendor } = await supabase
    .from('vendors')
    .select('id, name, bank_code, account_number, recipient_code')
    .eq('id', order.vendor_id)
    .maybeSingle();

  if (!vendor) {
    return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
  }

  if (!vendor.account_number || !vendor.bank_code) {
    return NextResponse.json(
      { error: 'Vendor is missing bank code or account number' },
      { status: 400 }
    );
  }

  try {
    let recipientCode = vendor.recipient_code as string | null;

    if (!recipientCode) {
      const recipient = await createTransferRecipient({
        name: vendor.name,
        accountNumber: vendor.account_number,
        bankCode: vendor.bank_code,
      });
      recipientCode = recipient.recipient_code;
      await supabase
        .from('vendors')
        .update({ recipient_code: recipientCode })
        .eq('id', vendor.id);
    }

    const reference = `restock_${order.id}_${Date.now()}`;
    const transfer = await initiateTransfer({
      amountKobo: Math.round(Number(order.total_amount) * 100),
      recipient: recipientCode,
      reason: `Restock: ${order.product_name}`,
      reference,
    });

    const transferData = transfer as { status?: string; reference?: string };

    await supabase
      .from('restock_orders')
      .update({
        payment_status: transferData.status === 'success' ? 'paid' : 'pending',
        paystack_reference: transferData.reference ?? reference,
      })
      .eq('id', order.id);

    return NextResponse.json({ transfer });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not pay vendor';
    await supabase
      .from('restock_orders')
      .update({ payment_status: 'failed' })
      .eq('id', order.id);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
