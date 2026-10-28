import { resolveAccount } from '@/lib/paystack';
import { ApiError, errorResponse, requireStaff } from '@/lib/server-auth';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    await requireStaff(request);
    const { account_number, bank_code } = await request.json();
    if (
      typeof account_number !== 'string' ||
      !/^\d{10}$/.test(account_number) ||
      typeof bank_code !== 'string' ||
      !bank_code
    )
      throw new ApiError('Valid bank and ten-digit account number required');
    return Response.json({
      account: await resolveAccount(account_number, bank_code),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
