'use client';

import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Button } from '@/components/Loading';
import { errorText, formatNaira } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { balance, type CreditSale } from './credit-sale';
import { Field } from '@/components/Field';

export function WriteOffDialog({
  sale,
  onClose,
  onSaved,
}: {
  sale: CreditSale;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await supabase.rpc('write_off_credit_sale', {
      p_credit_sale_id: sale.id,
      p_reason: reason,
    });
    setBusy(false);
    if (error) setError(errorText(error, 'Could not write off this sale'));
    else onSaved();
  }

  return (
    <Dialog
      title={`Write off · ${sale.customer_name}`}
      busy={busy}
      error={error}
      onClose={onClose}
    >
      <p className="text-sm text-gray-600">
        {formatNaira(balance(sale))} will be recorded as bad debt. This cannot
        be undone.
      </p>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="flex gap-3">
          <Button
            busy={busy}
            disabled={!reason.trim()}
            className="flex-1 min-h-11 bg-red-600 text-white rounded-lg px-4 py-2 disabled:opacity-50"
          >
            Write off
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
