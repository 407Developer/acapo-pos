'use client';

import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Field, fieldClass } from '@/components/Field';
import { Button } from '@/components/Loading';
import { errorText, formatNaira } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { keptQuantity, type CreditSale } from './credit-sale';

export function ReturnDialog({
  sale,
  onClose,
  onSaved,
}: {
  sale: CreditSale;
  onClose: () => void;
  onSaved: () => void;
}) {
  const items = sale.credit_sale_items.filter((item) => keptQuantity(item) > 0);
  const [itemId, setItemId] = useState(items[0].id);
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(true);
  const [returnKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const item = items.find(({ id }) => id === itemId) ?? items[0];
  const count = Number(quantity);
  const valid =
    Number.isInteger(count) && count > 0 && count <= keptQuantity(item);
  const value = item.unit_price * count;
  const refund = Number(
    Math.max(0, sale.amount_paid - (sale.total_amount - value)).toFixed(2),
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) {
      setError(`Enter a whole quantity from 1 to ${keptQuantity(item)}.`);
      return;
    }
    setBusy(true);
    setError('');
    const { error } = await supabase.rpc('record_credit_return', {
      p_item_id: item.id,
      p_quantity: count,
      p_reason: reason,
      p_restock: restock,
      p_refund: refund,
      p_key: returnKey,
    });
    setBusy(false);
    if (error) setError(errorText(error, 'Could not record the return'));
    else onSaved();
  }

  return (
    <Dialog
      title={`Return goods · ${sale.customer_name}`}
      busy={busy}
      error={error}
      onClose={onClose}
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <label className="block text-sm font-medium text-gray-700">
          Product
          <select
            value={itemId}
            onChange={(e) => setItemId(e.target.value)}
            className={fieldClass}
          >
            {items.map((option) => (
              <option key={option.id} value={option.id}>
                {option.product_name} ({keptQuantity(option)} with customer)
              </option>
            ))}
          </select>
        </label>
        <Field
          label="Quantity returned"
          type="number"
          min="1"
          max={keptQuantity(item)}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <Field
          label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <label className="flex items-center gap-2 min-h-11 text-sm font-medium text-gray-700">
          <input
            type="checkbox"
            checked={restock}
            onChange={(e) => setRestock(e.target.checked)}
            className="w-5 h-5"
          />
          Put the goods back in stock
        </label>
        {valid && (
          <p className="text-sm text-gray-600">
            {formatNaira(value - refund)} comes off what the customer owes.
            {refund > 0 && ` Give back ${formatNaira(refund)}.`}
          </p>
        )}
        <div className="flex gap-3">
          <Button
            busy={busy}
            disabled={!reason.trim()}
            className="flex-1 min-h-11 bg-blue-600 text-white rounded-lg px-4 py-2 disabled:opacity-50"
          >
            Record return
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
