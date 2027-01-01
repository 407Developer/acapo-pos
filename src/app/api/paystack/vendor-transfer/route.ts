import {
  createTransferRecipient,
  verifyTransfer,
  resolveAccount,
} from '@/lib/paystack';
import { sendPayout, settlePayout } from '@/lib/payout';
import {
  ApiError,
  errorResponse,
  requireOnlinePayments,
  requireStaff,
} from '@/lib/server-auth';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const { db, profile } = await requireStaff(request, true);
    await requireOnlinePayments(db, profile.organization_id);
    const { restock_order_id } = await request.json();
    const { data: order, error } = await db
      .from('restock_orders')
      .select('*')
      .eq('id', restock_order_id)
      .eq('organization_id', profile.organization_id)
      .single();
    if (error || !order) throw new ApiError('Restock order not found', 404);
    // A processing request is reconciled using its original reference; never send
    // another transfer after an uncertain network response.
    if (order.payment_status === 'processing') {
      const transfer = await settlePayout(
        db,
        order.paystack_reference,
        await verifyTransfer(order.paystack_reference),
      );
      return Response.json({ transfer });
    }
    if (!['pending', 'failed', 'reversed'].includes(order.payment_status))
      throw new ApiError('Payment already recorded');
    // Failed transfer references are terminal. A manager must record payment
    // manually after reconciliation; never reuse a failed reference for a new debit.
    if (order.paystack_reference)
      throw new ApiError(
        'Previous transfer failed. Reconcile it before recording a manual payment.',
      );
    const { data: vendor } = await db
      .from('vendors')
      .select('*')
      .eq('id', order.vendor_id)
      .eq('organization_id', profile.organization_id)
      .single();
    if (!vendor?.bank_code || !/^\d{10}$/.test(vendor.account_number || ''))
      throw new ApiError('Vendor bank details are required');
    const account = await resolveAccount(
      vendor.account_number,
      vendor.bank_code,
    );
    const recipient = await createTransferRecipient({
      name: account.account_name,
      accountNumber: vendor.account_number,
      bankCode: vendor.bank_code,
    });
    const { data: reference, error: reserveError } = await db.rpc(
      'pay_restock',
      { p_order_id: order.id, p_manual: false },
    );
    if (reserveError) throw reserveError;
    const transfer = await sendPayout(db, {
      reference,
      amount: Number(order.total_amount),
      recipient: recipient.recipient_code,
      reason: `Restock: ${order.product_name}`,
    });
    return Response.json({ transfer });
  } catch (error) {
    return errorResponse(error);
  }
}
