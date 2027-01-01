import {
  ApiError,
  errorResponse,
  requireOnlinePayments,
  requireStaff,
  verifyManagerPin,
} from '@/lib/server-auth';
import {
  createTransferRecipient,
  resolveAccount,
  verifyTransfer,
} from '@/lib/paystack';
import { sendPayout, settlePayout } from '@/lib/payout';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    const { db, user, profile } = await requireStaff(request, true);
    const { id, pin, approve, payout, check_status } = await request.json();
    if (typeof approve !== 'boolean' && !check_status)
      throw new ApiError('Approval decision required');
    const { data: row } = await db
      .from('approval_requests')
      .select('*')
      .eq('id', id)
      .eq('organization_id', profile.organization_id)
      .single();
    if (!row) throw new ApiError('Request not found', 404);
    if (check_status) {
      if (row.payment_status !== 'processing' || !row.paystack_reference)
        throw new ApiError('No transfer awaiting confirmation');
      const { status } = await settlePayout(
        db,
        row.paystack_reference,
        await verifyTransfer(row.paystack_reference),
      );
      return Response.json({ status });
    }
    await verifyManagerPin(db, user.id, profile.pin_hash, pin);
    let recipient: string | undefined;
    if (approve && payout) {
      await requireOnlinePayments(db, profile.organization_id);
      if (!row.account_number || !row.bank_code)
        throw new ApiError('Payee bank details required');
      const account = await resolveAccount(row.account_number, row.bank_code);
      if (account.account_name !== row.account_name)
        throw new ApiError('Payee details changed. Submit a new request.');
      recipient = (
        await createTransferRecipient({
          name: account.account_name,
          accountNumber: row.account_number,
          bankCode: row.bank_code,
        })
      ).recipient_code;
    }
    const { data: reference, error } = await db.rpc('resolve_approval', {
      p_id: id,
      p_actor: user.id,
      p_approve: approve,
      p_payout: Boolean(payout),
    });
    if (error) throw new Error(error.message);
    if (approve && payout && recipient) {
      await sendPayout(db, {
        reference,
        amount: Number(row.amount),
        recipient,
        reason: row.description,
      });
    }
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
