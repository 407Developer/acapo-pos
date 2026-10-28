import {
  requireStaff,
  verifyManagerPin,
  errorResponse,
} from '@/lib/server-auth';
export async function POST(request: Request) {
  try {
    const { db, user, profile } = await requireStaff(request, true);
    const { pin } = await request.json();
    await verifyManagerPin(db, user.id, profile.pin_hash, pin);
    return Response.json({ valid: true });
  } catch (error) {
    return errorResponse(error);
  }
}
