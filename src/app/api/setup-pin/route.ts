import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export async function POST(request: Request) {
  const { user_id, full_name, role, pin } = await request.json();

  if (!user_id || !full_name || !role || !pin) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  if (pin.length !== 4 || !/^\d{4}$/.test(pin)) {
    return NextResponse.json({ error: 'PIN must be 4 digits' }, { status: 400 });
  }

  const pin_hash = await bcrypt.hash(pin, 10);

  const { error } = await supabase.from('user_profiles').upsert({
    id: user_id,
    full_name,
    role,
    pin_hash,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
