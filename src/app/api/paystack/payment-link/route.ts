import { initializeTransaction, creditReference } from '@/lib/paystack';
import {
  ApiError,
  errorResponse,
  requireOnlinePayments,
  requireStaff,
} from '@/lib/server-auth';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    const { db, profile } = await requireStaff(request);
    await requireOnlinePayments(db, profile.organization_id);
    const { credit_sale_id } = await request.json();
    const { data: sale } = await db
      .from('credit_sales')
      .select('*')
      .eq('id', credit_sale_id)
      .eq('organization_id', profile.organization_id)
      .single();
    if (!sale || sale.status !== 'outstanding')
      throw new ApiError('Outstanding credit sale not found', 404);
    if (!sale.customer_email)
      throw new ApiError('Add the customer’s email to this credit sale first');
    const remaining = Number(sale.total_amount) - Number(sale.amount_paid);
    const tx = await initializeTransaction({
      email: sale.customer_email,
      amountKobo: Math.round(remaining * 100),
      reference: creditReference(sale.id),
      metadata: { credit_sale_id: sale.id },
      callbackUrl: `${new URL(request.url).origin}/payment-complete`,
    });
    return Response.json(tx);
  } catch (error) {
    return errorResponse(error);
  }
}
