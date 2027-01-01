import bcrypt from 'bcryptjs';
import { ApiError, errorResponse, requireStaff } from '@/lib/server-auth';
export async function POST(request: Request) {
  try {
    const { db, profile } = await requireStaff(request, true);
    if (profile.role !== 'admin')
      throw new ApiError('Admin role required', 403);
    const { email, password, full_name, role, pin } = await request.json();
    if (
      typeof full_name !== 'string' ||
      !full_name.trim() ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 8 ||
      !['admin', 'manager', 'cashier'].includes(role) ||
      typeof pin !== 'string' ||
      !/^\d{4}$/.test(pin)
    )
      throw new ApiError(
        'Valid name, email, role, password (8+ characters) and four-digit PIN required',
      );
    const { data, error } = await db.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user)
      throw new ApiError(error?.message || 'Could not create user');
    const { error: profileError } = await db.from('user_profiles').insert({
      id: data.user.id,
      organization_id: profile.organization_id,
      full_name: full_name.trim(),
      role,
      pin_hash: await bcrypt.hash(pin, 12),
    });
    if (profileError) {
      await db.auth.admin.deleteUser(data.user.id);
      throw new Error(profileError.message);
    }
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
