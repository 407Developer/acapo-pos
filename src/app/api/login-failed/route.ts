import { errorResponse, serviceClient } from '@/lib/server-auth';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    const { email } = await request.json();
    const { error } = await serviceClient().rpc('record_failed_login', {
      p_email: String(email),
    });
    if (error) throw error;
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
