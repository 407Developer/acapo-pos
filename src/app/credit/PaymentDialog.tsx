'use client';

import { useEffect, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Button } from '@/components/Loading';
import { errorText, formatDateTime, formatNaira } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { balance, type CreditSale } from './credit-sale';
import { Field } from '@/components/Field';

async function loadPayments(saleId: string) {
  const [payments, staff] = await Promise.all([
    supabase
      .from('credit_payments')
      .select('id,amount,reference,created_at,created_by')
      .eq('credit_sale_id', saleId)
      .order('created_at')
      .throwOnError(),
    supabase.from('user_profiles').select('id,full_name').throwOnError(),
  ]);
  const names = new Map(staff.data.map((s) => [s.id, s.full_name]));
  return payments.data.map((p) => ({
    ...p,
    source: p.created_by
      ? `Recorded by ${names.get(p.created_by) ?? 'staff'}`
      : p.reference.startsWith('legacy_')
        ? 'Earlier record'
        : 'Paid online with Paystack',
  }));
}

export function PaymentDialog({
  sale,
  onClose,
  onSaved,
}: {
  sale: CreditSale;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(String(balance(sale)));
  const [reference] = useState(() => `manual_${crypto.randomUUID()}`);
  const [payments, setPayments] =
    useState<Awaited<ReturnType<typeof loadPayments>>>();
  const [historyError, setHistoryError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await loadPayments(sale.id);
        if (active) setPayments(result);
      } catch (error) {
        if (active)
          setHistoryError(errorText(error, 'Could not load past payments'));
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [sale.id]);

  const returns = sale.credit_sale_items.flatMap((item) =>
    item.credit_returns.map((r) => ({
      ...r,
      product_name: item.product_name,
    })),
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = Number(amount);
    if (!(value > 0 && value <= balance(sale))) {
      setError(`Enter an amount up to ${formatNaira(balance(sale))}.`);
      return;
    }
    setBusy(true);
    setError('');
    const { error } = await supabase.rpc('record_credit_payment', {
      p_credit_sale_id: sale.id,
      p_amount: value,
      p_reference: reference,
    });
    setBusy(false);
    if (error) setError(errorText(error, 'Could not record the payment'));
    else onSaved();
  }

  return (
    <Dialog
      title={`Payments · ${sale.customer_name}`}
      busy={busy}
      error={error}
      onClose={onClose}
    >
      {sale.status === 'outstanding' && (
        <form onSubmit={submit} noValidate className="space-y-4">
          <p>Still owed: {formatNaira(balance(sale))}</p>
          <Field
            label="Amount received"
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Button
            busy={busy}
            className="w-full min-h-11 bg-blue-600 text-white rounded-lg px-4 py-2"
          >
            Record payment
          </Button>
        </form>
      )}
      <div className="space-y-2">
        <h3 className="font-medium">Payment history</h3>
        {historyError ? (
          <p role="alert" className="text-sm text-red-700">
            {historyError}
          </p>
        ) : !payments ? (
          <p className="text-sm text-gray-500">Loading payments…</p>
        ) : payments.length ? (
          <ul className="divide-y divide-gray-100">
            {payments.map((p) => (
              <li key={p.id} className="py-2 text-sm">
                <p className="flex justify-between gap-3">
                  <span className="font-medium">{formatNaira(p.amount)}</span>
                  <span className="text-gray-500">
                    {formatDateTime(p.created_at)}
                  </span>
                </p>
                <p className="text-gray-600">{p.source}</p>
                <p className="text-xs text-gray-400 break-all">{p.reference}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">No payments yet.</p>
        )}
      </div>
      {returns.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-medium">Goods returned</h3>
          <ul className="divide-y divide-gray-100">
            {returns.map((r) => (
              <li key={r.id} className="py-2 text-sm">
                <p className="flex justify-between gap-3">
                  <span className="font-medium">
                    {r.quantity} × {r.product_name}
                  </span>
                  <span className="text-gray-500">
                    {formatDateTime(r.created_at)}
                  </span>
                </p>
                <p className="text-gray-600">
                  Worth {formatNaira(r.amount)}
                  {r.refund_amount > 0 &&
                    `, ${formatNaira(r.refund_amount)} given back`}
                </p>
                <p className="text-gray-600 break-words">{r.reason}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button
        type="button"
        disabled={busy}
        onClick={onClose}
        className="w-full min-h-11 border rounded-lg px-4 py-2"
      >
        Close
      </Button>
    </Dialog>
  );
}
