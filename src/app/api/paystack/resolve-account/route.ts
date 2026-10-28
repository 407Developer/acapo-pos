import { NextResponse } from 'next/server';
import { paystackConfigured, resolveAccount } from '@/lib/paystack';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!paystackConfigured()) {
    return NextResponse.json({ error: 'Paystack is not configured' }, { status: 500 });
  }

  const { account_number, bank_code } = await request.json();

  if (!account_number || !bank_code) {
    return NextResponse.json(
      { error: 'account_number and bank_code are required' },
      { status: 400 }
    );
  }

  try {
    const account = await resolveAccount(account_number, bank_code);
    return NextResponse.json({ account });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not resolve account';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
