import crypto from 'crypto';

const PAYSTACK_BASE = 'https://api.paystack.co';

export function paystackConfigured(): boolean {
  return Boolean(process.env.PAYSTACK_SECRET_KEY);
}

type Json = Record<string, unknown>;

export class PaystackRefusal extends Error {}

async function paystackFetch<T = Json>(
  path: string,
  init?: { method?: string; body?: Json },
): Promise<T> {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new Error('PAYSTACK_SECRET_KEY is not set');

  const res = await fetch(`${PAYSTACK_BASE}${path}`, {
    method: init?.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });

  const json = (await res.json()) as {
    status: boolean;
    message: string;
    data: T;
  };
  if (!res.ok || !json.status) {
    const message = json.message || `Paystack request failed (${res.status})`;
    throw res.status >= 400 && res.status < 500 && res.status !== 408
      ? new PaystackRefusal(message)
      : new Error(message);
  }
  if (!json.data) throw new Error('Paystack sent an empty answer');
  return json.data;
}

export type PaystackCustomer = {
  id: number;
  customer_code: string;
  email: string;
};

export async function createCustomer(input: {
  email: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
}): Promise<PaystackCustomer> {
  return paystackFetch<PaystackCustomer>('/customer', {
    method: 'POST',
    body: {
      email: input.email,
      first_name: input.firstName,
      last_name: input.lastName,
      phone: input.phone,
    },
  });
}

export async function createDedicatedVirtualAccount(input: {
  customer: string;
  preferred_bank?: string;
  subaccount?: string;
}) {
  return paystackFetch('/dedicated_account', {
    method: 'POST',
    body: {
      customer: input.customer,
      preferred_bank: input.preferred_bank,
      subaccount: input.subaccount,
    },
  });
}

export type InitializedTransaction = {
  authorization_url: string;
  access_code: string;
  reference: string;
};

export async function initializeTransaction(input: {
  email: string;
  amountKobo: number;
  reference: string;
  callbackUrl?: string;
  metadata?: Json;
}): Promise<InitializedTransaction> {
  return paystackFetch<InitializedTransaction>('/transaction/initialize', {
    method: 'POST',
    body: {
      email: input.email,
      amount: input.amountKobo,
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata,
    },
  });
}

export type VerifiedTransaction = {
  status: string;
  reference: string;
  amount: number;
  currency: string;
  customer: { email: string };
  metadata: Json | null;
};

export async function verifyTransaction(
  reference: string,
): Promise<VerifiedTransaction> {
  return paystackFetch<VerifiedTransaction>(
    `/transaction/verify/${encodeURIComponent(reference)}`,
  );
}

export function paysCredit(
  payment: VerifiedTransaction,
  reference: string,
  creditSaleId: string,
): boolean {
  return (
    payment.status === 'success' &&
    payment.currency === 'NGN' &&
    payment.reference === reference &&
    payment.metadata?.credit_sale_id === creditSaleId
  );
}

export type Bank = { name: string; code: string };

export async function listBanks(): Promise<Bank[]> {
  return paystackFetch<Bank[]>('/bank?country=nigeria&currency=NGN');
}

export async function resolveAccount(accountNumber: string, bankCode: string) {
  return paystackFetch<{ account_number: string; account_name: string }>(
    `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
  );
}

export async function createTransferRecipient(input: {
  name: string;
  accountNumber: string;
  bankCode: string;
}) {
  return paystackFetch<{ recipient_code: string }>('/transferrecipient', {
    method: 'POST',
    body: {
      type: 'nuban',
      name: input.name,
      account_number: input.accountNumber,
      bank_code: input.bankCode,
      currency: 'NGN',
    },
  });
}

export async function initiateTransfer(input: {
  amountKobo: number;
  recipient: string;
  reason?: string;
  reference?: string;
}) {
  return paystackFetch<{
    status: string;
    reference: string;
    amount: number;
    currency: string;
  }>('/transfer', {
    method: 'POST',
    body: {
      source: 'balance',
      amount: input.amountKobo,
      recipient: input.recipient,
      reason: input.reason,
      reference: input.reference,
    },
  });
}

export async function verifyTransfer(reference: string) {
  return paystackFetch<{
    status: string;
    reference: string;
    amount: number;
    currency: string;
  }>(`/transfer/verify/${encodeURIComponent(reference)}`);
}

export function verifyWebhookSignature(
  rawBody: string,
  signature: string | null,
): boolean {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret || !signature) return false;

  const expected = crypto
    .createHmac('sha512', secret)
    .update(rawBody)
    .digest('hex');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected),
      Buffer.from(signature),
    );
  } catch {
    return false;
  }
}

export function creditReference(creditSaleId: string): string {
  return `credit_${creditSaleId}_${crypto.randomUUID()}`;
}

export function parseCreditReference(reference: string): string | null {
  return (
    /^credit_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_[\w-]+$/i.exec(
      reference,
    )?.[1] ?? null
  );
}
