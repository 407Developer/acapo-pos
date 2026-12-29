'use client';

import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Button } from '@/components/Loading';
import { errorText } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { CreditSale } from './credit-sale';
import { Field } from '@/components/Field';

export function EditSaleDialog({
  sale,
  canChangeDueDate,
  reason,
  onClose,
  onSaved,
}: {
  sale: CreditSale;
  canChangeDueDate: boolean;
  reason?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(sale.customer_name);
  const [email, setEmail] = useState(sale.customer_email ?? '');
  const [dueDate, setDueDate] = useState(sale.due_date ?? '');
  const [notes, setNotes] = useState(sale.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await supabase.rpc('update_credit_sale', {
      p_credit_sale_id: sale.id,
      p_customer_name: name,
      p_customer_email: email || null,
      p_due_date: dueDate || null,
      p_notes: notes || null,
    });
    setBusy(false);
    if (error) setError(errorText(error, 'Could not save the changes'));
    else onSaved();
  }

  return (
    <Dialog
      title={`Edit · ${sale.customer_name}`}
      busy={busy}
      error={error}
      onClose={onClose}
    >
      {reason && <p className="text-sm text-gray-600">{reason}</p>}
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field
          label="Customer name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Field
          label="Customer email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field
          label={
            canChangeDueDate || sale.status !== 'outstanding'
              ? 'Due date'
              : 'Due date (a manager can change this)'
          }
          type="date"
          disabled={!canChangeDueDate || sale.status !== 'outstanding'}
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
        />
        <Field
          label="Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <div className="flex gap-3">
          <Button
            busy={busy}
            className="flex-1 min-h-11 bg-blue-600 text-white rounded-lg px-4 py-2"
          >
            Save changes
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
