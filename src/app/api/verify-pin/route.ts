import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';

export async function POST(request: Request) {
  const { pin, hash } = await request.json();

  if (!pin || !hash) {
    return NextResponse.json({ valid: false, error: 'Missing pin or hash' });
  }

  const valid = await bcrypt.compare(pin, hash);
  return NextResponse.json({ valid });
}
