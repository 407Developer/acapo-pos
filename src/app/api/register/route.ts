import bcrypt from 'bcryptjs';
import { ApiError, errorResponse, serviceClient } from '@/lib/server-auth';

export const runtime = 'nodejs';

const filled = (value: unknown, longest: number): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.trim().length <= longest;

export async function POST(request: Request) {
  try {
    const { organization, full_name, email, password, pin } =
      await request.json();
    if (!filled(organization, 80))
      throw new ApiError('Organization name must be 1 to 80 characters');
    if (!filled(full_name, 120)) throw new ApiError('Enter your full name');
    if (!filled(email, 254) || !email.includes('@'))
      throw new ApiError('Enter a valid email');
    if (typeof password !== 'string' || password.length < 8)
      throw new ApiError('Password must be at least 8 characters');
    if (typeof pin !== 'string' || !/^\d{4}$/.test(pin))
      throw new ApiError('PIN must be exactly 4 digits');

    const db = serviceClient();
    const { data, error } = await db.auth.admin.createUser({
      email: email.trim(),
      password,
      email_confirm: true,
    });
    if (error || !data.user)
      throw new ApiError(error?.message || 'Could not create your account');
    const { error: registerError } = await db.rpc('register_organization', {
      p_user_id: data.user.id,
      p_name: organization,
      p_full_name: full_name,
      p_pin_hash: await bcrypt.hash(pin, 12),
    });
    if (registerError) {
      const { data: profile, error: profileError } = await db
        .from('user_profiles')
        .select('id')
        .eq('id', data.user.id)
        .maybeSingle();
      if (profile) return Response.json({ success: true });
      const undoError =
        profileError || (await db.auth.admin.deleteUser(data.user.id)).error;
      if (undoError)
        console.error('Could not remove an unfinished account', undoError);
      throw new ApiError(registerError.message);
    }
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
