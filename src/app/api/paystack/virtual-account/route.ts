import { NextResponse } from 'next/server';
import {
  requireOnlinePayments,
  requireStaff,
  errorResponse,
} from '@/lib/server-auth';
import {
  paystackConfigured,
  createCustomer,
  createDedicatedVirtualAccount,
} from '@/lib/paystack';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const { db, profile } = await requireStaff(request, true);
    await requireOnlinePayments(db, profile.organization_id);
  } catch (error) {
    return errorResponse(error);
  }
  if (!paystackConfigured()) {
    return NextResponse.json(
      { error: 'Paystack is not configured' },
      { status: 500 },
    );
  }

  const { email, first_name, last_name, phone, preferred_bank } =
    await request.json();

  if (!email) {
    return NextResponse.json({ error: 'email is required' }, { status: 400 });
  }

  try {
    const customer = await createCustomer({
      email,
      firstName: first_name,
      lastName: last_name,
      phone,
    });

    const account = await createDedicatedVirtualAccount({
      customer: customer.customer_code,
      preferred_bank,
    });

    return NextResponse.json({
      customer_code: customer.customer_code,
      account,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Could not create virtual account';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
