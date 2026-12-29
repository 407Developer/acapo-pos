'use client';

import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Field } from '@/components/Field';
import { Button } from '@/components/Loading';
import type { Customer } from '@/lib/customers';
import { errorText } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { useRole } from '@/lib/use-role';

export function CustomerDialog({
  customer,
  name = '',
  reason,
  onClose,
  onSaved,
}: {
  customer?: Customer;
  name?: string;
  reason?: string;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { isManager } = useRole();
  const [form, setForm] = useState({
    name: customer?.name ?? name,
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    limit: String(customer?.credit_limit ?? ''),
    notes: customer?.notes ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm({ ...form, [key]: event.target.value }),
  });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) {
      setError('Customer name is required');
      return;
    }
    setBusy(true);
    setError('');
    const { data, error } = await supabase.rpc('save_customer', {
      p_id: customer?.id ?? null,
      p_name: form.name,
      p_phone: form.phone || null,
      p_email: form.email || null,
      p_credit_limit: form.limit === '' ? null : Number(form.limit),
      p_notes: form.notes || null,
    });
    setBusy(false);
    if (error) setError(errorText(error, 'Could not save the customer'));
    else onSaved(data);
  }

  return (
    <Dialog
      title={customer ? `Edit · ${customer.name}` : 'Add customer'}
      busy={busy}
      error={error}
      onClose={onClose}
    >
      {reason && <p className="text-sm text-gray-600">{reason}</p>}
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field label="Customer name" {...field('name')} />
        <Field label="Phone" type="tel" {...field('phone')} />
        <Field
          label="Email (for payment links)"
          type="email"
          {...field('email')}
        />
        <Field
          label={
            isManager
              ? 'Credit limit (leave empty for no limit)'
              : 'Credit limit (a manager can change this)'
          }
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          disabled={!isManager}
          {...field('limit')}
        />
        <Field label="Notes" {...field('notes')} />
        <div className="flex gap-3">
          <Button
            busy={busy}
            className="flex-1 min-h-11 bg-blue-600 text-white rounded-lg px-4 py-2"
          >
            Save customer
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="flex-1 min-h-11 border rounded-lg px-4 py-2"
          >
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
