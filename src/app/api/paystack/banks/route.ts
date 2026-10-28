import { NextResponse } from 'next/server';
import { paystackConfigured, listBanks } from '@/lib/paystack';

export const runtime = 'nodejs';

export async function GET() {
  if (!paystackConfigured()) {
    return NextResponse.json({ error: 'Paystack is not configured' }, { status: 500 });
  }

  try {
    const banks = await listBanks();
    return NextResponse.json({ banks });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load banks';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
