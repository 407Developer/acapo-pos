'use client';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Button, PageSkeleton } from '@/components/Loading';
import { formatDateTime } from '@/lib/format';
import { downloadReceipt } from '@/lib/receipt';
import { ShoppingCart, Trash2 } from 'lucide-react';

type Product = {
  id: string;
  name: string;
  sell_price: number;
  stock_quantity: number;
};
type CartLine = { product_id: string; quantity: number };

export default function PosPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState('');
  const [selected, setSelected] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const checkoutKey = useRef<string | null>(null);

  async function load() {
    const { data, error } = await supabase
      .from('products')
      .select('id,name,sell_price,stock_quantity')
      .order('name');
    if (error) setMessage(error.message);
    if (data) setProducts(data);
    setLoading(false);
  }
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return load();
    });
    return () => {
      active = false;
    };
  }, []);
  function add() {
    const product = products.find((p) => p.id === selected);
    const qty = Number(quantity);
    const oldQty = cart.find((i) => i.product_id === selected)?.quantity ?? 0;
    if (
      !product ||
      !Number.isInteger(qty) ||
      qty <= 0 ||
      oldQty + qty > product.stock_quantity
    ) {
      setMessage(
        'Choose a product and a whole quantity within available stock.',
      );
      return;
    }
    checkoutKey.current = null;
    setCart(
      oldQty
        ? cart.map((i) =>
            i.product_id === selected ? { ...i, quantity: oldQty + qty } : i,
          )
        : [...cart, { product_id: selected, quantity: qty }],
    );
    setMessage('');
    setSelected('');
    setQuantity('1');
  }
  async function receipt(id: string) {
    const [{ data: tx, error }, { data: items, error: itemError }] =
      await Promise.all([
        supabase.from('transactions').select('*').eq('id', id).single(),
        supabase
          .from('transaction_items')
          .select('product_name,quantity,unit_price')
          .eq('transaction_id', id),
      ]);
    if (error || itemError || !tx || !items)
      throw new Error(
        'Sale saved. Receipt could not load; use Download receipt to retry.',
      );
    await downloadReceipt({
      title: 'RECEIPT',
      id,
      customer_name: tx.customer_name,
      details: [`Date: ${formatDateTime(tx.created_at)}`],
      items,
      summary: [['TOTAL', tx.amount_received]],
    });
  }
  async function checkout() {
    if (busy || !cart.length || !customer.trim()) return;
    setBusy(true);
    setMessage('');
    checkoutKey.current ??= crypto.randomUUID();
    try {
      const { data, error } = await supabase.rpc('process_checkout_cart', {
        p_items: cart,
        p_customer_name: customer.trim(),
        p_checkout_key: checkoutKey.current,
      });
      if (error) throw new Error(error.message);
      setReceiptId(data);
      setCart([]);
      setCustomer('');
      checkoutKey.current = null;
      setMessage('Sale completed.');
      await receipt(data);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Checkout failed. Retry with the same cart.',
      );
    } finally {
      setBusy(false);
      void load();
    }
  }
  const total = cart.reduce(
    (sum, i) =>
      sum +
      Number(products.find((p) => p.id === i.product_id)?.sell_price || 0) *
        i.quantity,
    0,
  );
  if (loading) return <PageSkeleton />;
  return (
    <div className="p-6 max-w-5xl">
      <h1 className="text-2xl font-bold mb-6 flex gap-2 items-center">
        <ShoppingCart />
        POS Checkout
      </h1>
      {message && (
        <p role="status" className="mb-4 p-4 bg-blue-50 rounded-lg break-words">
          {message}
        </p>
      )}
      {receiptId && (
        <Button
          busy={receiptBusy}
          className="text-blue-700 mb-4"
          onClick={() => {
            setReceiptBusy(true);
            void receipt(receiptId)
              .catch((e) => setMessage(e.message))
              .finally(() => setReceiptBusy(false));
          }}
        >
          Download receipt
        </Button>
      )}
      <fieldset disabled={busy} className="grid lg:grid-cols-2 gap-6">
        <div className="bg-surface rounded-xl shadow-sm p-5 space-y-4">
          <label className="block">
            Customer name
            <input
              aria-label="Customer name"
              className="mt-1 w-full border rounded-lg p-3"
              value={customer}
              onChange={(e) => {
                setCustomer(e.target.value);
                checkoutKey.current = null;
              }}
            />
          </label>
          <label className="block">
            Product
            <select
              aria-label="Product"
              className="mt-1 w-full border rounded-lg p-3"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">Select product</option>
              {products.map((p) => (
                <option
                  key={p.id}
                  value={p.id}
                  disabled={p.stock_quantity === 0}
                >
                  {p.name} · ₦{Number(p.sell_price).toLocaleString()} ·{' '}
                  {p.stock_quantity} left
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Quantity
            <input
              aria-label="Quantity"
              type="number"
              min="1"
              step="1"
              className="mt-1 w-full border rounded-lg p-3"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </label>
          <Button
            onClick={add}
            className="w-full bg-blue-50 text-blue-700 rounded-lg p-3"
          >
            Add to cart
          </Button>
        </div>
        <div className="bg-surface rounded-xl shadow-sm p-5">
          <h2 className="font-semibold mb-4">Cart · {cart.length} item(s)</h2>
          {!cart.length && (
            <p className="text-slate-500 py-8">Add products to start a sale.</p>
          )}
          <ul className="divide-y">
            {cart.map((i) => {
              const p = products.find((p) => p.id === i.product_id);
              return (
                <li key={i.product_id} className="py-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium break-words">{p?.name}</p>
                    <p className="text-sm text-slate-500">
                      {i.quantity} × ₦
                      {Number(p?.sell_price || 0).toLocaleString()}
                    </p>
                  </div>
                  <Button
                    aria-label={`Remove ${p?.name}`}
                    onClick={() => {
                      setCart(
                        cart.filter((x) => x.product_id !== i.product_id),
                      );
                      checkoutKey.current = null;
                    }}
                    className="p-3 text-red-600"
                  >
                    <Trash2 className="size-5" />
                  </Button>
                </li>
              );
            })}
          </ul>
          <p className="text-xl font-bold my-6">
            Total ₦{total.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
          </p>
          <Button
            busy={busy}
            disabled={!cart.length || !customer.trim()}
            onClick={checkout}
            className="w-full bg-primary text-white rounded-lg p-3 font-semibold"
          >
            {busy ? 'Processing sale…' : 'Checkout & print receipt'}
          </Button>
        </div>
      </fieldset>
    </div>
  );
}
