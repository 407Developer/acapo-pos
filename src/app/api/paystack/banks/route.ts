import { listBanks } from '@/lib/paystack';
import { errorResponse, requireStaff } from '@/lib/server-auth';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    await requireStaff(request);
    return Response.json({ banks: await listBanks() });
  } catch (error) {
    return errorResponse(error);
  }
}
