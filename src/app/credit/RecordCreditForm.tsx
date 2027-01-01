'use client';

import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Field, fieldClass } from '@/components/Field';
import { Button } from '@/components/Loading';
import type { CustomerBalance } from '@/lib/customers';
import { errorText, formatNaira, lagosToday } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { CustomerPicker } from './CustomerPicker';

const blankLine = { productId: '', quantity: '1' };
const blank = {
  customer: null as CustomerBalance | null,
  lines: [blankLine],
  dueDate: '',
  notes: '',
};

export function RecordCreditForm({
  version,
  onSubmit,
  onRecorded,
}: {
  version: number;
  onSubmit: () => void;
  onRecorded: () => void;
}) {
  const [products, setProducts] = useState<
    { id: string; name: string; sell_price: number; stock_quantity: number }[]
  >([]);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saleKey = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await supabase
        .from('products')
        .select('id,name,sell_price,stock_quantity')
        .order('name');
      if (!active) return;
      if (error) setError(errorText(error, 'Could not load products'));
      else setProducts(data);
    }
    load();
    return () => {
      active = false;
    };
  }, [version]);

  const set = (values: Partial<typeof blank>) => {
    saleKey.current = null;
    setForm((current) => ({ ...current, ...values }));
  };
  const setLine = (index: number, values: Partial<typeof blankLine>) =>
    set({
      lines: form.lines.map((line, i) =>
        i === index ? { ...line, ...values } : line,
      ),
    });

  const total = form.lines.reduce(
    (sum, line) =>
      sum +
      Number(products.find((p) => p.id === line.productId)?.sell_price ?? 0) *
        Number(line.quantity),
    0,
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    onSubmit();
    if (!form.customer) {
      setError('Choose a customer');
      return;
    }
    if (
      form.lines.some(
        ({ productId, quantity }) =>
          !productId ||
          !Number.isInteger(Number(quantity)) ||
          Number(quantity) <= 0,
      )
    ) {
      setError('Choose a product and a whole quantity on every line');
      return;
    }
    setBusy(true);
    setError('');
    saleKey.current ??= crypto.randomUUID();
    const { error } = await supabase.rpc('record_credit_sale', {
      p_items: form.lines.map(({ productId, quantity }) => ({
        product_id: productId,
        quantity: Number(quantity),
      })),
      p_customer_id: form.customer.id,
      p_due_date: form.dueDate || null,
      p_notes: form.notes || null,
      p_key: saleKey.current,
    });
    setBusy(false);
    if (error) {
      setError(errorText(error, 'Could not record the credit sale'));
      return;
    }
    set(blank);
    onRecorded();
  }

  return (
    <section className="bg-surface rounded-xl shadow-md p-4 sm:p-6 mb-6 space-y-4">
      <h2 className="text-lg font-semibold text-gray-900">
        Give goods on credit
      </h2>
      <CustomerPicker
        customer={form.customer}
        onChange={(customer) => set({ customer })}
      />
      <form onSubmit={submit} noValidate className="space-y-4">
        <ul className="space-y-3">
          {form.lines.map((line, index) => (
            <li
              key={index}
              className="grid grid-cols-[minmax(0,1fr)_5rem_auto] gap-2 items-end"
            >
              <label className="block text-sm font-medium text-gray-700">
                Product
                <select
                  value={line.productId}
                  onChange={(e) =>
                    setLine(index, { productId: e.target.value })
                  }
                  className={fieldClass}
                >
                  <option value="">Select product</option>
                  {products.map((p) => (
                    <option
                      key={p.id}
                      value={p.id}
                      disabled={p.stock_quantity < 1}
                    >
                      {p.name} — {formatNaira(p.sell_price)} (Stock:{' '}
                      {p.stock_quantity})
                    </option>
                  ))}
                </select>
              </label>
              <Field
                label="Quantity"
                type="number"
                min="1"
                value={line.quantity}
                onChange={(e) => setLine(index, { quantity: e.target.value })}
              />
              <button
                type="button"
                aria-label={`Remove product ${index + 1}`}
                disabled={form.lines.length === 1}
                onClick={() =>
                  set({ lines: form.lines.filter((_, i) => i !== index) })
                }
                className="min-h-11 min-w-11 flex items-center justify-center rounded-lg text-red-700 hover:bg-red-50 disabled:opacity-30"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => set({ lines: [...form.lines, blankLine] })}
            className="inline-flex items-center gap-1 min-h-11 text-sm font-medium text-blue-700"
          >
            <Plus className="w-4 h-4" /> Add another product
          </button>
          <p className="font-semibold">Total: {formatNaira(total || 0)}</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field
            label="Due date"
            type="date"
            min={lagosToday()}
            value={form.dueDate}
            onChange={(e) => set({ dueDate: e.target.value })}
          />
          <Field
            label="Notes (optional)"
            value={form.notes}
            onChange={(e) => set({ notes: e.target.value })}
          />
        </div>
        {error && (
          <p
            role="alert"
            className="p-3 rounded-lg text-sm bg-red-100 text-red-800"
          >
            {error}
          </p>
        )}
        <Button
          busy={busy}
          className="w-full sm:w-auto min-h-11 bg-primary text-white px-6 py-2.5 rounded-lg font-medium hover:bg-primary-hover disabled:opacity-50"
        >
          Record credit sale
        </Button>
      </form>
    </section>
  );
}
