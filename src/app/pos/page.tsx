'use client';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Button, PageSkeleton } from '@/components/Loading';
import { formatDateTime } from '@/lib/format';
import { SHOW_NEW_DATA, useOffline } from '@/lib/offline';
import { checkOut, saleTotal, useWaitingSales } from '@/lib/offline-sales';
import { downloadReceipt, type ReceiptData } from '@/lib/receipt';
import { ShoppingCart, Trash2 } from 'lucide-react';

type Product = {
  id: string;
  name: string;
  sell_price: number;
  stock_quantity: number;
};
type CartLine = { product_id: string; quantity: number };

export default function PosPage() {
  const [savedProducts, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState('');
  const [selected, setSelected] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [receipt, setReceipt] = useState<ReceiptData>();
  const [receiptBusy, setReceiptBusy] = useState(false);
  const checkoutKey = useRef<string | null>(null);
  const offline = useOffline();
  const waitingSales = useWaitingSales();
  const waitingItems = waitingSales
    .filter((sale) => !sale.refused)
    .flatMap((sale) => sale.items);
  const products = savedProducts.map((product) => ({
    ...product,
    stock_quantity: waitingItems
      .filter((item) => item.product_id === product.id)
      .reduce((left, item) => left - item.quantity, product.stock_quantity),
  }));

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
    window.addEventListener(SHOW_NEW_DATA, load);
    return () => {
      active = false;
      window.removeEventListener(SHOW_NEW_DATA, load);
    };
  }, [offline, waitingSales]);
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
  async function printReceipt(data: ReceiptData) {
    setReceiptBusy(true);
    try {
      await downloadReceipt(data);
    } catch {
      setMessage(
        'Sale saved. Receipt could not load; use Download receipt to retry.',
      );
    } finally {
      setReceiptBusy(false);
    }
  }
  async function checkout() {
    if (busy || !cart.length || !customer.trim()) return;
    setBusy(true);
    setMessage('');
    checkoutKey.current ??= crypto.randomUUID();
    const sale = {
      key: checkoutKey.current,
      customer: customer.trim(),
      items,
    };
    try {
      const { error, noAnswer, soldAt } = await checkOut(sale);
      if (error && !noAnswer) throw new Error(error.message);
      const data = {
        title: 'RECEIPT',
        id: sale.key,
        customer_name: sale.customer,
        details: [`Date: ${formatDateTime(soldAt)}`],
        items,
        summary: [['TOTAL', total]],
      } satisfies ReceiptData;
      setReceipt(data);
      setCart([]);
      setCustomer('');
      checkoutKey.current = null;
      if (!noAnswer) setMessage('Sale completed.');
      await printReceipt(data);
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
  const items = cart.map(({ product_id, quantity }) => {
    const product = products.find((p) => p.id === product_id);
    return {
      product_id,
      product_name: product?.name ?? '',
      quantity,
      unit_price: Number(product?.sell_price ?? 0),
    };
  });
  const total = saleTotal(items);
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
      {receipt && (
        <Button
          busy={receiptBusy}
          className="text-blue-700 mb-4"
          onClick={() => void printReceipt(receipt)}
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
                  disabled={p.stock_quantity <= 0}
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
            {items.map((i) => {
              return (
                <li key={i.product_id} className="py-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium break-words">{i.product_name}</p>
                    <p className="text-sm text-slate-500">
                      {i.quantity} × ₦{i.unit_price.toLocaleString()}
                    </p>
                  </div>
                  <Button
                    aria-label={`Remove ${i.product_name}`}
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
