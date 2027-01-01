'use client';
import { useCallback, useEffect, useState } from 'react';
import { Field } from '@/components/Field';
import { supabase } from '@/lib/supabase';
import { Button, PageSkeleton } from '@/components/Loading';
import { Undo2 } from 'lucide-react';
type Item = {
  id: string;
  transaction_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  cost_price: number | null;
  transactions: { customer_name: string; created_at: string };
};
type Product = { id: string; name: string; stock_quantity: number };
export default function ReturnsPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [returns, setReturns] = useState<
    {
      id: string;
      transaction_item_id: string;
      quantity: number;
      refund_amount: number;
      reason: string;
      created_at: string;
    }[]
  >([]);
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(true);
  const [receipt, setReceipt] = useState('');
  const [productId, setProductId] = useState('');
  const [change, setChange] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const load = useCallback(async (transactionId = '') => {
    try {
      let query = supabase
        .from('transaction_items')
        .select('*,transactions!inner(customer_name,created_at)')
        .eq('affects_stock', true);
      if (transactionId) query = query.eq('transaction_id', transactionId);
      const [i, p, r] = await Promise.all([
        query
          .order('created_at', {
            referencedTable: 'transactions',
            ascending: false,
          })
          .limit(100),
        supabase
          .from('products')
          .select('id,name,stock_quantity')
          .order('name'),
        supabase
          .from('sale_returns')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
      ]);
      if (i.error || p.error || r.error)
        throw new Error((i.error || p.error || r.error)!.message);
      setItems(i.data || []);
      setProducts(p.data || []);
      setReturns(r.data || []);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not load stock data');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return load();
    });
    return () => {
      active = false;
    };
  }, [load]);
  async function submitReturn(e: React.FormEvent) {
    e.preventDefault();
    setBusy('return');
    setMessage('');
    try {
      const { error } = await supabase.rpc('record_sale_return', {
        p_item_id: itemId,
        p_quantity: Number(quantity),
        p_reason: reason,
        p_restock: restock,
      });
      if (error) throw new Error(error.message);
      setMessage(
        'Return recorded and refund deducted from the ledger. Give the customer the refund manually.',
      );
      setItemId('');
      setQuantity('1');
      setReason('');
      await load(receipt);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Return failed');
    } finally {
      setBusy('');
    }
  }
  async function adjust(e: React.FormEvent) {
    e.preventDefault();
    setBusy('adjust');
    setMessage('');
    try {
      const { error } = await supabase.rpc('adjust_stock', {
        p_product_id: productId,
        p_quantity_change: Number(change),
        p_reason: adjustReason,
      });
      if (error) throw new Error(error.message);
      setMessage('Stock adjustment recorded.');
      setChange('');
      setAdjustReason('');
      await load(receipt);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Adjustment failed');
    } finally {
      setBusy('');
    }
  }
  if (loading) return <PageSkeleton />;
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold flex gap-2 items-center mb-6">
        <Undo2 />
        Returns & Stock Adjustments
      </h1>
      {message && (
        <p role="status" className="p-4 mb-4 rounded-lg bg-blue-50">
          {message}
        </p>
      )}
      <p className="text-sm text-slate-500 mb-5">
        Managers and admins can refund POS purchases or adjust stock. Refunds
        use the original sale prices and costs. The ledger records the refund;
        customer repayment is manual.
      </p>
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="bg-surface rounded-xl p-5 space-y-4">
          <h2 className="font-semibold text-lg">Return a sold item</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setItemId('');
              void load(receipt);
            }}
            className="flex items-end gap-2"
          >
            <div className="flex-1 min-w-0">
              <Field
                label="Receipt transaction ID (optional)"
                value={receipt}
                onChange={(e) => setReceipt(e.target.value)}
              />
            </div>
            <Button className="border rounded-lg px-4 min-h-11">
              Find sale
            </Button>
          </form>
          <form onSubmit={submitReturn} className="space-y-4">
            <label className="block">
              Sold item
              <select
                aria-label="Sold item"
                required
                value={itemId}
                onChange={(e) => setItemId(e.target.value)}
                className="border rounded-lg w-full p-3"
              >
                <option value="">Select from up to 100 sale items</option>
                {items.map((i) => (
                  <option
                    key={i.id}
                    value={i.id}
                    disabled={i.cost_price === null}
                  >
                    {i.transactions.customer_name} · {i.product_name} ×{' '}
                    {i.quantity} ·{' '}
                    {new Date(i.transactions.created_at).toLocaleDateString()}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Return quantity
              <input
                aria-label="Return quantity"
                required
                type="number"
                min="1"
                step="1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="border rounded-lg w-full p-3"
              />
            </label>
            <label className="block">
              Return reason
              <textarea
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="border rounded-lg w-full p-3"
              />
            </label>
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={restock}
                onChange={(e) => setRestock(e.target.checked)}
              />
              Put returned units back in stock
            </label>
            <Button
              busy={busy === 'return'}
              disabled={!!busy || !itemId}
              className="bg-primary text-white rounded-lg px-4 py-3"
            >
              Record return & refund
            </Button>
          </form>
        </section>
        <form onSubmit={adjust} className="bg-surface rounded-xl p-5 space-y-4">
          <h2 className="font-semibold text-lg">Stock adjustment</h2>
          <label className="block">
            Product
            <select
              aria-label="Adjustment product"
              required
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              className="border rounded-lg w-full p-3"
            >
              <option value="">Select product</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.stock_quantity} in stock
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Units to add or remove
            <input
              aria-label="Stock quantity change"
              required
              type="number"
              step="1"
              value={change}
              onChange={(e) => setChange(e.target.value)}
              placeholder="e.g. -2 for damaged units"
              className="border rounded-lg w-full p-3"
            />
          </label>
          <label className="block">
            Adjustment reason
            <textarea
              required
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              className="border rounded-lg w-full p-3"
            />
          </label>
          <Button
            busy={busy === 'adjust'}
            disabled={
              !!busy || !Number.isInteger(Number(change)) || !Number(change)
            }
            className="bg-secondary text-white rounded-lg px-4 py-3"
          >
            Record adjustment
          </Button>
        </form>
      </div>
      <section className="bg-surface rounded-xl p-5 mt-6">
        <h2 className="font-semibold mb-4">Recent refunds</h2>
        {!returns.length && (
          <p className="text-slate-500">No returns recorded.</p>
        )}
        {returns.map((r) => (
          <div key={r.id} className="py-3 border-b">
            <p>
              {r.quantity} unit(s) · ₦{Number(r.refund_amount).toLocaleString()}{' '}
              · {new Date(r.created_at).toLocaleString()}
            </p>
            <p className="text-sm text-slate-500">{r.reason}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
