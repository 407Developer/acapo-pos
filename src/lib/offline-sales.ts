'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { signedInUser, supabase } from './supabase';

export type Sale = {
  key: string;
  customer: string;
  items: {
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price: number;
  }[];
};
export type WaitingSale = Sale & {
  userId: string;
  soldAt: string;
  refused?: string;
};

const STORE = 'waiting-sale:';
const CHANGED = 'waiting-sales-changed';
const patience = 8000;
let checkingOut = '';

export const saleTotal = (items: Sale['items']) =>
  items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);

const waitingSales = () =>
  Object.entries(localStorage)
    .filter(([name]) => name.startsWith(STORE) && name !== STORE + checkingOut)
    .map(([, sale]) => JSON.parse(sale) as WaitingSale)
    .sort((a, b) => a.soldAt.localeCompare(b.soldAt));

const stillWaiting = (key: string) =>
  waitingSales().find((sale) => sale.key === key && !sale.refused);

const changed = () => window.dispatchEvent(new Event(CHANGED));

function store(sale: WaitingSale) {
  localStorage.setItem(STORE + sale.key, JSON.stringify(sale));
  changed();
}

export function removeSale(key: string) {
  localStorage.removeItem(STORE + key);
  changed();
}

function subscribe(listener: () => void) {
  window.addEventListener(CHANGED, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useWaitingSales() {
  const text = useSyncExternalStore(
    subscribe,
    () => JSON.stringify(waitingSales()),
    () => '[]',
  );
  return useMemo(() => JSON.parse(text) as WaitingSale[], [text]);
}

const noAnswer = { error: null, status: 0 };

async function askServer(sale: WaitingSale, soldAt?: string) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (session?.user.id !== sale.userId) return noAnswer;
  if (soldAt && !stillWaiting(sale.key)) return noAnswer;
  return supabase
    .rpc('process_checkout_cart', {
      p_items: sale.items.map(({ product_id, quantity, unit_price }) => ({
        product_id,
        quantity,
        unit_price,
      })),
      p_customer_name: sale.customer,
      p_checkout_key: sale.key,
      ...(soldAt && { p_sold_at: soldAt }),
    })
    .setHeader('Authorization', `Bearer ${session.access_token}`);
}

async function recordSale(sale: WaitingSale, soldAt?: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof noAnswer>((resolve) => {
    timer = setTimeout(() => resolve(noAnswer), patience);
  });
  try {
    const { error, status } = await Promise.race([
      askServer(sale, soldAt).catch(() => noAnswer),
      late,
    ]);
    return { error, noAnswer: status === 0 };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkOut(sale: Sale) {
  const userId = signedInUser();
  if (!userId) throw new Error('Sign in again to save this sale.');
  const waiting = { ...sale, userId, soldAt: new Date().toISOString() };
  checkingOut = sale.key;
  store(waiting);
  try {
    const result = await recordSale(waiting);
    if (!result.noAnswer) removeSale(sale.key);
    return { ...result, soldAt: waiting.soldAt };
  } finally {
    checkingOut = '';
    changed();
  }
}

let sending = false;

export async function sendWaitingSales(userId: string) {
  if (sending) return;
  sending = true;
  try {
    for (const { key } of waitingSales()) {
      const sale = stillWaiting(key);
      if (sale?.userId !== userId) continue;
      const result = await recordSale(sale, sale.soldAt);
      if (result.noAnswer && !stillWaiting(key)) continue;
      if (result.noAnswer) return;
      if (!result.error) removeSale(sale.key);
      else if (!/^(P0001|2[23])/.test(result.error.code)) return;
      else if (localStorage.getItem(STORE + sale.key))
        store({ ...sale, refused: result.error.message });
    }
  } finally {
    sending = false;
  }
}

export function trySaleAgain(sale: WaitingSale) {
  store({ ...sale, refused: undefined });
  return sendWaitingSales(sale.userId);
}
