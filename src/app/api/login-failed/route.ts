import { after } from 'next/server';
import { serviceClient } from '@/lib/server-auth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const report = await request.json().catch(() => null);
  after(async () => {
    try {
      const { error } = await serviceClient().rpc('record_failed_login', {
        p_email: String(report?.email),
      });
      if (error) throw error;
    } catch (error) {
      console.error('Could not record a wrong password', error);
    }
  });
  return new Response(null, { status: 204 });
}
