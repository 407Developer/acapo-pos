import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function serviceClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key)
    throw new ApiError('Server database credentials are not configured', 503);
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
export async function requireStaff(request: Request, manager = false) {
  const token = request.headers.get('authorization')?.replace(/^Bearer /i, '');
  if (!token) throw new ApiError('Sign in to continue', 401);
  const db = serviceClient();
  const {
    data: { user },
    error,
  } = await db.auth.getUser(token);
  if (error || !user) throw new ApiError('Session expired', 401);
  const { data: profile } = await db
    .from('user_profiles')
    .select('id,role,pin_hash')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || (manager && !['admin', 'manager'].includes(profile.role)))
    throw new ApiError('Permission denied', 403);
  return { db, user, profile };
}
export async function verifyManagerPin(
  db: ReturnType<typeof serviceClient>,
  userId: string,
  hash: string,
  pin: unknown,
) {
  // Database timestamps survive serverless cold starts and multiple instances.
  const { data, error } = await db.rpc('consume_pin_attempt', {
    p_user_id: userId,
  });
  if (error) throw new ApiError(error.message, 503);
  if (!data)
    throw new ApiError('Too many PIN attempts. Try again in 15 minutes.', 429);
  if (
    typeof pin !== 'string' ||
    !/^\d{4}$/.test(pin) ||
    !(await bcrypt.compare(pin, hash))
  ) {
    const { error: logError } = await db.rpc('app_log_access', {
      p_user_id: userId,
      p_action: 'PIN_FAILED',
    });
    if (logError) console.error('Could not record a wrong PIN', logError);
    throw new ApiError('Incorrect PIN', 403);
  }
  const { error: clearError } = await db
    .from('pin_attempts')
    .delete()
    .eq('user_id', userId);
  if (clearError) throw new ApiError(clearError.message, 503);
}
export function errorResponse(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : error &&
          typeof error === 'object' &&
          'message' in error &&
          typeof error.message === 'string'
        ? error.message
        : 'Request failed';
  return Response.json(
    { error: message },
    { status: error instanceof ApiError ? error.status : 500 },
  );
}
