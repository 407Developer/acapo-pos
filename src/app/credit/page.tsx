'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { HandCoins, CheckCircle, XCircle, Clock, Link2 } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

type Product = {
  id: string;
  name: string;
  sell_price: number;
  stock_quantity: number;
};

type CreditSale = {
  id: string;
  customer_name: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  total_amount: number;
  status: 'outstanding' | 'paid' | 'written_off';
  due_date: string | null;
  notes: string | null;
  write_off_reason: string | null;
  created_at: string;
  resolved_at: string | null;
};

const statusStyles: Record<CreditSale['status'], string> = {
  outstanding: 'bg-yellow-100 text-yellow-800',
  paid: 'bg-green-100 text-green-800',
  written_off: 'bg-red-100 text-red-800',
};

const statusLabels: Record<CreditSale['status'], string> = {
  outstanding: 'Outstanding',
  paid: 'Paid',
  written_off: 'Written Off',
};

export default function CreditPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [sales, setSales] = useState<CreditSale[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const fetchData = useCallback(async () => {
    const [{ data: prod }, { data: credit }] = await Promise.all([
      supabase.from('products').select('*').order('name'),
      supabase.from('credit_sales').select('*').order('created_at', { ascending: false }),
    ]);
    if (prod) setProducts(prod);
    if (credit) setSales(credit);
  }, []);

  useEffect(() => {
    async function run() {
      await fetchData();
    }
    run();
  }, [fetchData]);

  async function handleRecord() {
    const qty = parseInt(quantity);
    if (!customerName.trim() || !productId || isNaN(qty) || qty <= 0) {
      setMessage({ type: 'error', text: 'Customer, product and a valid quantity are required' });
      return;
    }

    setLoading(true);
    setMessage(null);

    const { error } = await supabase.rpc('record_credit_sale', {
      p_product_id: productId,
      p_quantity: qty,
      p_customer_name: customerName.trim(),
      p_due_date: dueDate || null,
      p_notes: notes.trim() || null,
      p_customer_email: customerEmail.trim() || null,
    });

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({ type: 'success', text: 'Credit sale recorded — goods released, awaiting payment' });
      setCustomerName('');
      setCustomerEmail('');
      setProductId('');
      setQuantity('1');
      setDueDate('');
      setNotes('');
      fetchData();
    }
    setLoading(false);
  }

  async function handleSettle(sale: CreditSale) {
    if (!confirm(`Mark ${sale.customer_name}'s ₦${sale.total_amount.toLocaleString()} as paid?`)) return;
    setBusyId(sale.id);
    setMessage(null);
    const { error } = await supabase.rpc('settle_credit_sale', { p_credit_sale_id: sale.id });
    setBusyId(null);
    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({ type: 'success', text: 'Payment received and allocated to the accounts' });
      fetchData();
    }
  }

  async function handleWriteOff(sale: CreditSale) {
    const reason = prompt(`Write off ${sale.customer_name}'s ₦${sale.total_amount.toLocaleString()} as bad debt? Enter a reason:`);
    if (reason === null) return;
    setBusyId(sale.id);
    setMessage(null);
    const { error } = await supabase.rpc('write_off_credit_sale', {
      p_credit_sale_id: sale.id,
      p_reason: reason.trim() || null,
    });
    setBusyId(null);
    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({ type: 'success', text: 'Credit sale written off as bad debt' });
      fetchData();
    }
  }

  async function handlePaymentLink(sale: CreditSale) {
    setBusyId(sale.id);
    setMessage(null);
    try {
      const res = await fetch('/api/paystack/payment-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credit_sale_id: sale.id }),
      });
      const result = await res.json();
      if (!res.ok || result.error) {
        setMessage({ type: 'error', text: result.error || 'Could not create payment link' });
        return;
      }
      try {
        await navigator.clipboard.writeText(result.authorization_url);
      } catch {
        // clipboard may be blocked; the link is still shown in the message
      }
      setMessage({
        type: 'success',
        text: `Payment link copied — ${result.authorization_url}`,
      });
    } catch {
      setMessage({ type: 'error', text: 'Could not create payment link' });
    } finally {
      setBusyId(null);
    }
  }

  const outstanding = sales.filter((s) => s.status === 'outstanding');
  const paidTotal = sales.filter((s) => s.status === 'paid').reduce((sum, s) => sum + s.total_amount, 0);
  const outstandingTotal = outstanding.reduce((sum, s) => sum + s.total_amount, 0);
  const writtenOffTotal = sales.filter((s) => s.status === 'written_off').reduce((sum, s) => sum + s.total_amount, 0);

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
        <HandCoins className="w-6 h-6" />
        Credit Sales (Debtors)
      </h1>

      {message && (
        <div
          className={twMerge(
            'mb-4 p-3 rounded-lg text-sm',
            message.type === 'success' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
          )}
        >
          {message.text}
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="bg-white rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500">Outstanding</p>
          <p className="text-2xl font-bold text-yellow-600">
            ₦{outstandingTotal.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
          </p>
          <p className="text-xs text-gray-400 mt-1">{outstanding.length} open invoice(s)</p>
        </div>
        <div className="bg-white rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500">Collected</p>
          <p className="text-2xl font-bold text-green-600">
            ₦{paidTotal.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
          </p>
        </div>
        <div className="bg-white rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500">Bad Debt (written off)</p>
          <p className="text-2xl font-bold text-red-600">
            ₦{writtenOffTotal.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
          </p>
        </div>
      </div>

      {/* Record form */}
      <div className="bg-white rounded-xl shadow-md p-6 mb-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Give Goods on Credit</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
          <input
            type="text"
            placeholder="Customer name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="email"
            placeholder="Customer email (for payment link)"
            value={customerEmail}
            onChange={(e) => setCustomerEmail(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">Select product</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — ₦{p.sell_price.toLocaleString()} (Stock: {p.stock_quantity})
              </option>
            ))}
          </select>
          <input
            type="number"
            min="1"
            placeholder="Quantity"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="text"
            placeholder="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <button
          onClick={handleRecord}
          disabled={loading}
          className="bg-blue-600 text-white px-6 py-2.5 rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? 'Recording...' : 'Record Credit Sale'}
        </button>
      </div>

      {/* Credit list */}
      <div className="bg-white rounded-xl shadow-md overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50">
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">Customer</th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">Item</th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">Amount</th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">Due</th>
              <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">Status</th>
              <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sales.map((sale) => (
              <tr key={sale.id} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="py-3 px-4 font-medium">{sale.customer_name}</td>
                <td className="py-3 px-4 text-gray-600">
                  {sale.product_name} × {sale.quantity}
                </td>
                <td className="py-3 px-4 text-right font-semibold">
                  ₦{sale.total_amount.toLocaleString()}
                </td>
                <td className="py-3 px-4 text-gray-500 text-sm">
                  {sale.due_date ? new Date(sale.due_date).toLocaleDateString() : '—'}
                </td>
                <td className="py-3 px-4 text-center">
                  <span className={twMerge('px-2 py-1 rounded-full text-xs font-medium', statusStyles[sale.status])}>
                    {statusLabels[sale.status]}
                  </span>
                </td>
                <td className="py-3 px-4 text-center whitespace-nowrap">
                  {sale.status === 'outstanding' ? (
                    <>
                      <button
                        onClick={() => handlePaymentLink(sale)}
                        disabled={busyId === sale.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded disabled:opacity-50"
                      >
                        <Link2 className="w-4 h-4" /> Pay Link
                      </button>
                      <button
                        onClick={() => handleSettle(sale)}
                        disabled={busyId === sale.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-green-700 bg-green-50 hover:bg-green-100 rounded ml-1 disabled:opacity-50"
                      >
                        <CheckCircle className="w-4 h-4" /> Mark Paid
                      </button>
                      <button
                        onClick={() => handleWriteOff(sale)}
                        disabled={busyId === sale.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded ml-1 disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4" /> Write Off
                      </button>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs text-gray-400">
                      <Clock className="w-4 h-4" />
                      {sale.resolved_at ? new Date(sale.resolved_at).toLocaleDateString() : '—'}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {sales.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-gray-500">
                  No credit sales recorded yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
