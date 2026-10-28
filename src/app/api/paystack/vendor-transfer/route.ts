import {
  createTransferRecipient,
  initiateTransfer,
  verifyTransfer,
  resolveAccount,
} from '@/lib/paystack';
import { ApiError, errorResponse, requireStaff } from '@/lib/server-auth';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const { db } = await requireStaff(request, true);
    const { restock_order_id } = await request.json();
    const { data: order, error } = await db
      .from('restock_orders')
      .select('*')
      .eq('id', restock_order_id)
      .single();
    if (error || !order) throw new ApiError('Restock order not found', 404);
    // A processing request is reconciled using its original reference; never send
    // another transfer after an uncertain network response.
    if (order.payment_status === 'processing') {
      const transfer = await verifyTransfer(order.paystack_reference);
      if (
        transfer.currency !== 'NGN' ||
        transfer.reference !== order.paystack_reference
      )
        throw new ApiError('Transfer verification mismatch');
      const { error: reconcileError } = await db.rpc('reconcile_payout', {
        p_reference: transfer.reference,
        p_status: transfer.status,
        p_amount: transfer.amount / 100,
      });
      if (reconcileError) throw reconcileError;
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
    // Keep reservations on API/network errors. The webhook or status check will
    // determine the outcome without risking a second payout.
    const transfer = await initiateTransfer({
      amountKobo: Math.round(Number(order.total_amount) * 100),
      recipient: recipient.recipient_code,
      reference,
      reason: `Restock: ${order.product_name}`,
    });
    if (['success', 'failed', 'reversed'].includes(transfer.status)) {
      const { error: reconcileError } = await db.rpc('reconcile_payout', {
        p_reference: reference,
        p_status: transfer.status,
        p_amount: Number(order.total_amount),
      });
      if (reconcileError) throw reconcileError;
    }
    return Response.json({ transfer });
  } catch (error) {
    return errorResponse(error);
  }
}
