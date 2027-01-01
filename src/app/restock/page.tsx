'use client';

import { useState, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import {
  PackagePlus,
  Send,
  TrendingUp,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { apiFetch } from '@/lib/api-client';
import { Button, PageSkeleton } from '@/components/Loading';
import { LoadError, StaleNotice } from '@/components/LoadError';
import { isLowStock } from '@/lib/stock';
import { useLiveData } from '@/lib/use-live-data';
import { useOrganization } from '@/lib/use-organization';

type Product = {
  id: string;
  name: string;
  cost_price: number;
  sell_price: number;
  stock_quantity: number;
};

type Vendor = {
  id: string;
  name: string;
  account_number: string | null;
  bank_code: string | null;
  account_name: string | null;
};

type RestockOrder = {
  id: string;
  vendor_id: string | null;
  vendor_name: string | null;
  product_name: string;
  quantity: number;
  unit_cost: number;
  total_amount: number;
  old_cost_price: number | null;
  new_cost_price: number | null;
  old_sell_price: number | null;
  new_sell_price: number | null;
  borrowed_from_acc2b: number;
  payment_status:
    'pending' | 'processing' | 'paid' | 'manual' | 'failed' | 'reversed';
  created_at: string;
};

type RestockNeed = { product_id: string; quantity: number };

type StockMovement = {
  id: string;
  product_id: string | null;
  product_name: string;
  movement_type: 'sale' | 'credit_sale' | 'restock' | 'adjustment' | 'return';
  quantity_change: number;
  unit_price: number | null;
  created_at: string;
};

const payments: Record<
  RestockOrder['payment_status'],
  { label: string; style: string }
> = {
  pending: { label: 'Not paid yet', style: 'bg-yellow-100 text-yellow-800' },
  processing: {
    label: 'Payout processing',
    style: 'bg-blue-100 text-blue-800',
  },
  paid: { label: 'Paid', style: 'bg-green-100 text-green-800' },
  manual: { label: 'Paid manually', style: 'bg-green-100 text-green-800' },
  failed: { label: 'Payout failed', style: 'bg-red-100 text-red-800' },
  reversed: {
    label: 'Payout returned',
    style: 'bg-orange-100 text-orange-800',
  },
};

const movementStyles: Record<StockMovement['movement_type'], string> = {
  sale: 'bg-blue-100 text-blue-800',
  credit_sale: 'bg-purple-100 text-purple-800',
  restock: 'bg-green-100 text-green-800',
  adjustment: 'bg-gray-100 text-gray-800',
  return: 'bg-orange-100 text-orange-800',
};

function money(n: number) {
  return `₦${n.toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;
}

const nothing = {
  products: [] as Product[],
  vendors: [] as Vendor[],
  orders: [] as RestockOrder[],
  movements: [] as StockMovement[],
  needs: [] as RestockNeed[],
};

async function loadRestock() {
  const since = new Date(new Date().setHours(-30 * 24, 0, 0, 0)).toISOString();
  const [products, vendors, orders, movements, needs] = await Promise.all([
    supabase.from('products').select('*').throwOnError().order('name'),
    supabase.from('vendors').select('*').throwOnError().order('name'),
    supabase
      .from('restock_orders')
      .select('*')
      .throwOnError()
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('stock_movements')
      .select('*')
      .throwOnError()
      .gte('created_at', since)
      .setHeader('saved-as', 'recent-stock-movements')
      .order('created_at', { ascending: false })
      .limit(50),
    supabase.from('restock_needs').select('*').throwOnError(),
  ]);
  return {
    products: products.data as Product[],
    vendors: vendors.data as Vendor[],
    orders: orders.data as RestockOrder[],
    movements: movements.data as StockMovement[],
    needs: needs.data as RestockNeed[],
  };
}

export default function RestockPage() {
  const organization = useOrganization();
  const { data, error: loadError, refresh } = useLiveData(loadRestock);
  const { products, vendors, orders, movements, needs } = data ?? nothing;

  const [vendorId, setVendorId] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [totalAmount, setTotalAmount] = useState('');
  const [newSellPrice, setNewSellPrice] = useState('');
  const [note, setNote] = useState('');
  const form = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const selectedProduct = products.find((p) => p.id === productId);

  const qty = Number(quantity) || 0;
  const total = parseFloat(totalAmount) || 0;
  const unitCost = qty > 0 && total > 0 ? total / qty : 0;

  const currentMargin =
    selectedProduct && selectedProduct.sell_price > 0
      ? (selectedProduct.sell_price - selectedProduct.cost_price) /
        selectedProduct.sell_price
      : 0;

  const suggestedSell =
    unitCost > 0 && currentMargin > 0 && currentMargin < 1
      ? Math.round((unitCost / (1 - currentMargin)) * 100) / 100
      : 0;

  const proposedSell = parseFloat(newSellPrice) || 0;
  const proposedMargin =
    proposedSell > 0 ? ((proposedSell - unitCost) / proposedSell) * 100 : 0;

  const suggestions = useMemo(() => {
    const needed = new Map(needs.map((n) => [n.product_id, n.quantity]));
    return products
      .map((product) => ({ product, toRestock: needed.get(product.id) ?? 0 }))
      .filter(
        ({ product, toRestock }) =>
          toRestock > 0 || isLowStock(product.stock_quantity),
      )
      .sort((a, b) => b.toRestock - a.toRestock);
  }, [products, needs]);

  function pickProduct(id: string) {
    setProductId(id);
    const p = products.find((pr) => pr.id === id);
    if (p) setNewSellPrice(String(p.sell_price));
  }

  function startRestock(id: string, toRestock: number) {
    pickProduct(id);
    setQuantity(String(toRestock || 1));
    form.current?.scrollIntoView({ behavior: 'smooth' });
  }

  async function handleRestock() {
    if (!selectedProduct || !Number.isInteger(qty) || qty <= 0 || total <= 0) {
      setMessage({
        type: 'error',
        text: 'Select a product and enter a valid quantity and total amount',
      });
      return;
    }

    setLoading(true);
    setMessage(null);

    const { error } = await supabase.rpc('record_restock', {
      p_vendor_id: vendorId || null,
      p_product_id: productId,
      p_quantity: qty,
      p_total_amount: total,
      p_new_sell_price: proposedSell > 0 ? proposedSell : null,
      p_note: note.trim() || null,
    });

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({
        type: 'success',
        text: `Restock recorded — ${qty} unit(s) added, cost price set to ${money(unitCost)}, payment pending; confirm manual payment or pay the vendor.`,
      });
      setProductId('');
      setQuantity('1');
      setTotalAmount('');
      setNewSellPrice('');
      setNote('');
      void refresh();
    }
    setLoading(false);
  }

  async function handlePayVendor(order: RestockOrder) {
    setPayingId(order.id);
    setMessage(null);
    try {
      const res = await apiFetch('/api/paystack/vendor-transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restock_order_id: order.id }),
      });
      const result = await res.json();
      if (!res.ok || result.error) {
        setMessage({
          type: 'error',
          text: result.error || 'Could not pay vendor',
        });
      } else {
        setMessage({
          type: 'success',
          text: `Transfer initiated to ${order.vendor_name || 'vendor'}`,
        });
      }
    } catch {
      setMessage({ type: 'error', text: 'Could not pay vendor' });
    }
    setPayingId(null);
    void refresh();
  }

  async function handleManualPayment(order: RestockOrder) {
    if (
      !confirm(
        `Confirm ₦${Number(order.total_amount).toLocaleString()} has been paid manually?`,
      )
    )
      return;
    setPayingId(order.id);
    const { error } = await supabase.rpc('pay_restock', {
      p_order_id: order.id,
      p_manual: true,
    });
    setMessage({
      type: error ? 'error' : 'success',
      text: error?.message || 'Manual payment recorded.',
    });
    setPayingId(null);
    void refresh();
  }

  if (!data)
    return loadError ? <LoadError message={loadError} /> : <PageSkeleton />;
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
        <PackagePlus className="w-6 h-6" />
        Restock
      </h1>
      {loadError && <StaleNotice />}

      {message && (
        <div
          className={twMerge(
            'mb-4 p-3 rounded-lg text-sm',
            message.type === 'success'
              ? 'bg-green-100 text-green-800'
              : 'bg-red-100 text-red-800',
          )}
        >
          {message.text}
        </div>
      )}

      {/* Restock needed */}
      <div className="bg-surface rounded-xl shadow-md p-4 sm:p-5 mb-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-1 flex items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-orange-500" />
          Restock needed
        </h2>
        <p className="text-sm text-gray-500 mb-4">
          To restock is the number of units sold that you have not replaced yet.
          Products that are low in stock are listed too.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-0!">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="text-left py-2 px-1 sm:px-3 font-semibold text-gray-600 text-sm">
                  Product
                </th>
                <th className="text-right py-2 px-1 sm:px-3 font-semibold text-gray-600 text-sm">
                  In stock
                </th>
                <th className="text-right py-2 px-1 sm:px-3 font-semibold text-gray-600 text-sm">
                  To restock
                </th>
                <th className="text-center py-2 px-1 sm:px-3 font-semibold text-gray-600 text-sm">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {suggestions.map(({ product, toRestock }) => (
                <tr key={product.id} className="border-b border-gray-100">
                  <td className="w-full py-2 px-1 sm:px-3 text-sm sm:text-base font-medium wrap-anywhere">
                    {product.name}
                  </td>
                  <td className="py-2 px-1 sm:px-3 text-right">
                    <span
                      className={twMerge(
                        'px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap',
                        isLowStock(product.stock_quantity)
                          ? 'bg-red-100 text-red-800'
                          : 'bg-green-100 text-green-800',
                      )}
                    >
                      {product.stock_quantity.toLocaleString()}
                      {isLowStock(product.stock_quantity) && ' · Low'}
                    </span>
                  </td>
                  <td className="py-2 px-1 sm:px-3 text-right font-semibold">
                    {toRestock.toLocaleString()}
                  </td>
                  <td className="py-2 px-1 sm:px-3 text-center">
                    <button
                      onClick={() => startRestock(product.id, toRestock)}
                      className="px-2 sm:px-3 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded"
                    >
                      Restock
                    </button>
                  </td>
                </tr>
              ))}
              {suggestions.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-gray-500">
                    Nothing to restock right now.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Restock form */}
      <div
        ref={form}
        className="scroll-mt-20 md:scroll-mt-4 bg-surface rounded-xl shadow-md p-6 mb-6"
      >
        <h2 className="text-lg font-semibold text-gray-900 mb-4">
          Record a restock
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-4">
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Vendor
            </label>
            <select
              value={vendorId}
              onChange={(e) => setVendorId(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">No vendor (unassigned)</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Product
            </label>
            <select
              value={productId}
              onChange={(e) => pickProduct(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Select product</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Stock: {p.stock_quantity})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Quantity
            </label>
            <input
              type="number"
              min="1"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Total amount vendor is asking (₦)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={totalAmount}
              onChange={(e) => setTotalAmount(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              New selling price (₦)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={newSellPrice}
              onChange={(e) => setNewSellPrice(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Invoice 042"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {selectedProduct && (
          <div className="bg-gray-50 rounded-lg p-4 mb-4 text-sm">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <p className="text-gray-500">New unit cost</p>
                <p className="font-bold text-gray-900">
                  {unitCost > 0 ? money(unitCost) : '—'}
                </p>
                <p className="text-xs text-gray-400">
                  was {money(selectedProduct.cost_price)}
                </p>
              </div>
              <div>
                <p className="text-gray-500">Selling price</p>
                <p className="font-bold text-gray-900">
                  {proposedSell > 0 ? money(proposedSell) : '—'}
                </p>
                <p className="text-xs text-gray-400">
                  was {money(selectedProduct.sell_price)}
                </p>
              </div>
              <div>
                <p className="text-gray-500">Profit margin per unit</p>
                <p className="font-bold text-green-700">
                  {proposedSell > 0 && unitCost > 0
                    ? `${proposedMargin.toFixed(1)}%`
                    : '—'}
                </p>
                {suggestedSell > 0 && (
                  <button
                    onClick={() => setNewSellPrice(String(suggestedSell))}
                    className="text-xs text-blue-600 hover:underline mt-1"
                  >
                    Keep {Math.round(currentMargin * 100)}% margin → use{' '}
                    {money(suggestedSell)}
                  </button>
                )}
              </div>
            </div>
            <p className="text-xs text-gray-400 mt-3 flex items-center gap-1">
              <Info className="w-3.5 h-3.5" />
              Cost price will be set to the exact new unit price. Profit on this
              new capital is sell price − new unit cost.
            </p>
          </div>
        )}

        <Button
          busy={loading}
          onClick={handleRestock}
          disabled={loading}
          className="bg-primary text-white px-6 py-2.5 rounded-lg font-medium hover:bg-primary-hover disabled:opacity-50"
        >
          {loading ? 'Recording...' : 'Receive stock (payment pending)'}
        </Button>
      </div>

      {/* Restock history */}
      <div className="bg-surface rounded-xl shadow-md overflow-x-auto mb-6">
        <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <TrendingUp className="w-5 h-5" />
            Restock history
          </h2>
        </div>
        <table className="w-full min-w-[900px]">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50">
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Date
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Vendor
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Product
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Qty
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Unit cost
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Total
              </th>
              <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">
                Goods
              </th>
              <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">
                Payment
              </th>
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => {
              const canPay =
                organization?.online_payments &&
                !['paid', 'manual', 'failed', 'reversed'].includes(
                  order.payment_status,
                ) &&
                order.vendor_id &&
                vendors.find((v) => v.id === order.vendor_id)?.account_number;
              return (
                <tr key={order.id} className="border-b border-gray-100">
                  <td className="py-3 px-4 text-gray-500 text-sm">
                    {new Date(order.created_at).toLocaleDateString()}
                  </td>
                  <td className="py-3 px-4">{order.vendor_name || '—'}</td>
                  <td className="py-3 px-4 font-medium">
                    {order.product_name}
                    {order.borrowed_from_acc2b > 0 && (
                      <p className="text-xs text-orange-600">
                        {money(order.borrowed_from_acc2b)} borrowed from ACC_2B
                      </p>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right">{order.quantity}</td>
                  <td className="py-3 px-4 text-right">
                    {money(order.unit_cost)}
                  </td>
                  <td className="py-3 px-4 text-right font-semibold">
                    {money(order.total_amount)}
                  </td>
                  <td className="py-3 px-4 text-center">
                    <span className="px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800">
                      Received
                    </span>
                  </td>
                  <td className="py-3 px-4 text-center whitespace-nowrap">
                    <span
                      className={twMerge(
                        'px-2 py-1 rounded-full text-xs font-medium',
                        payments[order.payment_status].style,
                      )}
                    >
                      {payments[order.payment_status].label}
                    </span>
                    {canPay && (
                      <Button
                        busy={payingId === order.id}
                        onClick={() => handlePayVendor(order)}
                        disabled={payingId === order.id}
                        className="ml-2 inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-primary hover:bg-primary-hover rounded disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {payingId === order.id
                          ? 'Checking…'
                          : order.payment_status === 'processing'
                            ? 'Check payout'
                            : 'Pay Vendor'}
                      </Button>
                    )}
                    {['pending', 'failed', 'reversed'].includes(
                      order.payment_status,
                    ) && (
                      <Button
                        busy={payingId === order.id}
                        onClick={() => handleManualPayment(order)}
                        className="ml-2 px-3 py-2 border rounded-lg text-xs"
                      >
                        Confirm manual payment
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
            {orders.length === 0 && (
              <tr>
                <td colSpan={8} className="py-8 text-center text-gray-500">
                  No restocks recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Stock movements */}
      <div className="bg-surface rounded-xl shadow-md overflow-x-auto">
        <div className="px-5 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">
            Goods taken out / added (last 30 days)
          </h2>
        </div>
        <table className="w-full min-w-[640px]">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50">
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Date
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Product
              </th>
              <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">
                Type
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Change
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Unit price
              </th>
            </tr>
          </thead>
          <tbody>
            {movements.map((m) => (
              <tr key={m.id} className="border-b border-gray-100">
                <td className="py-2.5 px-4 text-gray-500 text-sm">
                  {new Date(m.created_at).toLocaleDateString()}
                </td>
                <td className="py-2.5 px-4 font-medium">{m.product_name}</td>
                <td className="py-2.5 px-4 text-center">
                  <span
                    className={twMerge(
                      'px-2 py-1 rounded-full text-xs font-medium',
                      movementStyles[m.movement_type],
                    )}
                  >
                    {m.movement_type.replace('_', ' ')}
                  </span>
                </td>
                <td
                  className={twMerge(
                    'py-2.5 px-4 text-right font-semibold',
                    m.quantity_change < 0 ? 'text-red-600' : 'text-green-600',
                  )}
                >
                  {m.quantity_change > 0 ? '+' : ''}
                  {m.quantity_change}
                </td>
                <td className="py-2.5 px-4 text-right text-gray-600">
                  {m.unit_price != null ? money(Number(m.unit_price)) : '—'}
                </td>
              </tr>
            ))}
            {movements.length === 0 && (
              <tr>
                <td colSpan={5} className="py-8 text-center text-gray-500">
                  No stock movements in the last 30 days.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
