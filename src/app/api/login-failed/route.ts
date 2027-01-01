import { after } from 'next/server';
import { serviceClient } from '@/lib/server-auth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const attempt = await request.json().catch(() => null);
  after(async () => {
    const { email, password } = attempt ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') return;
    try {
      const { auth } = serviceClient();
      const { error: refusal } = await auth.signInWithPassword({
        email,
        password,
      });
      if (!refusal) await auth.signOut({ scope: 'local' });
      if (refusal?.code !== 'invalid_credentials') return;
      const { error } = await serviceClient().rpc('record_failed_login', {
        p_email: email,
      });
      if (error) throw error;
    } catch (error) {
      console.error('Could not record a wrong password', error);
    }
  });
  return new Response(null, { status: 204 });
}
