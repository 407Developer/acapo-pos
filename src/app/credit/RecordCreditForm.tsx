'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/Loading';
import { errorText, formatNaira, lagosToday } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { Field, fieldClass } from '@/components/Field';

const blank = {
  name: '',
  email: '',
  productId: '',
  quantity: '1',
  dueDate: '',
  notes: '',
};

export function RecordCreditForm({ onRecorded }: { onRecorded: () => void }) {
  const [products, setProducts] = useState<
    { id: string; name: string; sell_price: number; stock_quantity: number }[]
  >([]);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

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

  const set = (values: Partial<typeof blank>) =>
    setForm((current) => ({ ...current, ...values }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const quantity = Number(form.quantity);
    if (
      !form.name.trim() ||
      !form.productId ||
      !Number.isInteger(quantity) ||
      quantity <= 0
    ) {
      setError('Customer, product and a valid quantity are required');
      return;
    }
    setBusy(true);
    setError('');
    const { error } = await supabase.rpc('record_credit_sale', {
      p_product_id: form.productId,
      p_quantity: quantity,
      p_customer_name: form.name,
      p_due_date: form.dueDate || null,
      p_notes: form.notes || null,
      p_customer_email: form.email || null,
    });
    setBusy(false);
    if (error) {
      setError(errorText(error, 'Could not record the credit sale'));
      return;
    }
    setForm(blank);
    setVersion((current) => current + 1);
    onRecorded();
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="bg-white rounded-xl shadow-md p-4 sm:p-6 mb-6"
    >
      <h2 className="text-lg font-semibold text-gray-900 mb-4">
        Give goods on credit
      </h2>
      {error && (
        <p
          role="alert"
          className="mb-4 p-3 rounded-lg text-sm bg-red-100 text-red-800"
        >
          {error}
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
        <Field
          label="Customer name"
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
        />
        <Field
          label="Customer email (for payment links)"
          type="email"
          value={form.email}
          onChange={(e) => set({ email: e.target.value })}
        />
        <label className="block text-sm font-medium text-gray-700">
          Product
          <select
            value={form.productId}
            onChange={(e) => set({ productId: e.target.value })}
            className={fieldClass}
          >
            <option value="">Select product</option>
            {products.map((p) => (
              <option key={p.id} value={p.id} disabled={p.stock_quantity < 1}>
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
          value={form.quantity}
          onChange={(e) => set({ quantity: e.target.value })}
        />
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
      <Button
        busy={busy}
        className="w-full sm:w-auto min-h-11 bg-blue-600 text-white px-6 py-2.5 rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50"
      >
        Record credit sale
      </Button>
    </form>
  );
}
