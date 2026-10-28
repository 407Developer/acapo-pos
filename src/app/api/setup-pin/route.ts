import bcrypt from 'bcryptjs';
import { ApiError, errorResponse, serviceClient } from '@/lib/server-auth';
export async function POST(request: Request) {
  try {
    const db = serviceClient();
    const token = request.headers
      .get('authorization')
      ?.replace(/^Bearer /i, '');
    if (!token)
      throw new ApiError('Sign in before setting up your profile', 401);
    const {
      data: { user },
    } = await db.auth.getUser(token);
    if (!user) throw new ApiError('Session expired', 401);
    const { user_id, full_name, role, pin } = await request.json();
    if (
      typeof pin !== 'string' ||
      !/^\d{4}$/.test(pin) ||
      typeof full_name !== 'string' ||
      !full_name.trim()
    )
      throw new ApiError('Name and four-digit PIN required');
    const { data: actor } = await db
      .from('user_profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (actor?.role === 'admin') {
      if (!['admin', 'manager', 'cashier'].includes(role))
        throw new ApiError('Invalid role');
      const { error } = await db
        .from('user_profiles')
        .upsert({
          id: user_id,
          full_name: full_name.trim(),
          role,
          pin_hash: await bcrypt.hash(pin, 12),
        });
      if (error) throw new Error(error.message);
    } else {
      if (
        user_id !== user.id ||
        !process.env.BOOTSTRAP_ADMIN_EMAIL ||
        user.email?.toLowerCase() !==
          process.env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      )
        throw new ApiError('Ask an admin to add your team profile', 403);
      const { error } = await db.rpc('bootstrap_admin', {
        p_user_id: user.id,
        p_full_name: full_name.trim(),
        p_pin_hash: await bcrypt.hash(pin, 12),
      });
      if (error) throw new ApiError(error.message, 403);
    }
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
