'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { ShoppingCart, DollarSign, Package, TrendingUp, AlertCircle, CheckCircle, User, History } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

type Account = {
  id: string;
  name: string;
  balance: number;
};

type Product = {
  id: string;
  name: string;
  sku: string;
  cost_price: number;
  sell_price: number;
  stock_quantity: number;
};

type TransactionItem = {
  product_name: string;
  quantity: number;
  unit_price: number;
};

type Transaction = {
  id: string;
  customer_name: string;
  created_at: string;
  items: TransactionItem[];
  total: number;
};

type LedgerEntry = {
  id: string;
  account_id: string;
  type: 'CREDIT' | 'DEBIT';
  amount: number;
  description: string;
  created_at: string;
};

export default function Home() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  const [selectedProduct, setSelectedProduct] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [customerName, setCustomerName] = useState('');

  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [expenseLoading, setExpenseLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [expenseCategory, setExpenseCategory] = useState('');
  const [expenseDescription, setExpenseDescription] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');

  async function fetchAccounts() {
    const { data } = await supabase.from('accounts').select('*');
    if (data) setAccounts(data);
  }

  async function fetchProducts() {
    const { data } = await supabase.from('products').select('*').order('name');
    if (data) setProducts(data);
  }

  async function fetchLedgerEntries() {
    const { data } = await supabase
      .from('ledger_entries')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(10);
    if (data) setLedgerEntries(data);
  }

  async function fetchTransactions() {
    const { data: txRows, error: txErr } = await supabase
      .from('transactions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);

    if (txErr || !txRows) return;

    const txIds = txRows.map((t) => t.id);
    if (txIds.length === 0) {
      setTransactions([]);
      return;
    }

    const { data: itemRows } = await supabase
      .from('transaction_items')
      .select('*')
      .in('transaction_id', txIds);

    const itemsByTx: Record<string, TransactionItem[]> = {};
    if (itemRows) {
      for (const item of itemRows) {
        if (!itemsByTx[item.transaction_id]) itemsByTx[item.transaction_id] = [];
        itemsByTx[item.transaction_id].push({
          product_name: item.product_name,
          quantity: item.quantity,
          unit_price: item.unit_price,
        });
      }
    }

    const grouped: Transaction[] = txRows.map((tx) => {
      const items = itemsByTx[tx.id] || [];
      const total = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
      return { id: tx.id, customer_name: tx.customer_name, created_at: tx.created_at, items, total };
    });

    setTransactions(grouped);
  }

  const refreshDynamic = useCallback(async () => {
    await Promise.all([fetchAccounts(), fetchLedgerEntries(), fetchTransactions()]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      await fetchProducts();
      await refreshDynamic();
    }
    init();
    const interval = setInterval(async () => {
      if (!cancelled) await refreshDynamic();
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [refreshDynamic]);

  async function handleCheckout() {
    const qty = parseInt(quantity);
    if (!selectedProduct || isNaN(qty) || qty <= 0) {
      setMessage({ type: 'error', text: 'Please select a product and valid quantity' });
      return;
    }
    if (!customerName.trim()) {
      setMessage({ type: 'error', text: 'Customer name is required' });
      return;
    }

    setCheckoutLoading(true);
    setMessage(null);

    const { error } = await supabase.rpc('process_checkout', {
      p_product_id: selectedProduct,
      p_quantity: qty,
      p_customer_name: customerName.trim(),
    });

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({ type: 'success', text: 'Checkout processed successfully!' });
      setSelectedProduct('');
      setQuantity('1');
      setCustomerName('');
      await Promise.all([fetchProducts(), refreshDynamic()]);
    }
    setCheckoutLoading(false);
  }

  async function handleExpense() {
    const amt = parseFloat(expenseAmount);
    if (!expenseCategory || !expenseDescription || isNaN(amt) || amt <= 0) {
      setMessage({ type: 'error', text: 'Please fill all expense fields with valid values' });
      return;
    }

    setExpenseLoading(true);
    setMessage(null);

    const { error } = await supabase.rpc('record_expense_entry', {
      p_category: expenseCategory,
      p_description: expenseDescription,
      p_amount: amt,
    });

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({ type: 'success', text: 'Expense recorded successfully!' });
      setExpenseCategory('');
      setExpenseDescription('');
      setExpenseAmount('');
      await refreshDynamic();
    }
    setExpenseLoading(false);
  }

  function groupByDate(txs: Transaction[]) {
    const groups: Record<string, Transaction[]> = {};
    for (const tx of txs) {
      const date = new Date(tx.created_at).toLocaleDateString('en-NG', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
      if (!groups[date]) groups[date] = [];
      groups[date].push(tx);
    }
    return groups;
  }

  const accountColors: Record<string, string> = {
    ACC_1: 'bg-blue-500',
    ACC_2A: 'bg-green-500',
    ACC_2B: 'bg-purple-500',
    ACC_3: 'bg-orange-500',
  };

  const accountIcons: Record<string, React.ReactNode> = {
    ACC_1: <DollarSign className="w-5 h-5" />,
    ACC_2A: <Package className="w-5 h-5" />,
    ACC_2B: <TrendingUp className="w-5 h-5" />,
    ACC_3: <AlertCircle className="w-5 h-5" />,
  };

  const groupedTransactions = groupByDate(transactions);

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-7xl mx-auto">
        <h1 className="text-3xl font-bold text-gray-900 mb-8">Accounting POS Dashboard</h1>

        {message && (
          <div
            className={twMerge(
              'mb-6 p-4 rounded-lg flex items-center gap-2',
              message.type === 'success' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
            )}
          >
            {message.type === 'success' ? <CheckCircle className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
            {message.text}
          </div>
        )}

        {/* Account Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          {accounts.map((account) => (
            <div key={account.id} className="bg-white rounded-xl shadow-md p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className={twMerge('p-2 rounded-lg text-white', accountColors[account.id])}>
                  {accountIcons[account.id]}
                </div>
                <div>
                  <h3 className="font-semibold text-gray-900">{account.id}</h3>
                  <p className="text-sm text-gray-500">{account.name}</p>
                </div>
              </div>
              <p className="text-2xl font-bold text-gray-900">
                ₦{account.balance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
              </p>
            </div>
          ))}
        </div>

        {/* POS Section */}
        <div className="bg-white rounded-xl shadow-md p-6 mb-8">
          <h2 className="text-xl font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <ShoppingCart className="w-5 h-5" />
            POS Checkout
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Customer Name</label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g. Mr. Doe"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Product</label>
              <select
                value={selectedProduct}
                onChange={(e) => setSelectedProduct(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Select a product</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name} (₦{product.sell_price.toLocaleString()}) - Stock: {product.stock_quantity}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Quantity</label>
              <input
                type="number"
                min="1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="flex items-end">
              <button
                onClick={handleCheckout}
                disabled={checkoutLoading}
                className={twMerge(
                  'w-full bg-blue-600 text-white px-6 py-2 rounded-lg font-medium transition-colors',
                  checkoutLoading ? 'opacity-50 cursor-not-allowed' : 'hover:bg-blue-700'
                )}
              >
                {checkoutLoading ? 'Processing...' : 'Process Sale'}
              </button>
            </div>
          </div>
        </div>

        {/* Expense Form */}
        <div className="bg-white rounded-xl shadow-md p-6 mb-8">
          <h2 className="text-xl font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <AlertCircle className="w-5 h-5" />
            Record Expense
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Category</label>
              <input
                type="text"
                value={expenseCategory}
                onChange={(e) => setExpenseCategory(e.target.value)}
                placeholder="e.g., Rent, Utilities"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
              <input
                type="text"
                value={expenseDescription}
                onChange={(e) => setExpenseDescription(e.target.value)}
                placeholder="Expense details"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Amount (₦)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="flex items-end">
              <button
                onClick={handleExpense}
                disabled={expenseLoading}
                className={twMerge(
                  'w-full bg-orange-600 text-white px-6 py-2 rounded-lg font-medium transition-colors',
                  expenseLoading ? 'opacity-50 cursor-not-allowed' : 'hover:bg-orange-700'
                )}
              >
                {expenseLoading ? 'Recording...' : 'Record Expense'}
              </button>
            </div>
          </div>
        </div>

        {/* Purchase History */}
        <div className="bg-white rounded-xl shadow-md p-6 mb-8">
          <h2 className="text-xl font-semibold text-gray-900 mb-6 flex items-center gap-2">
            <History className="w-5 h-5" />
            Purchase History
          </h2>
          {Object.keys(groupedTransactions).length === 0 ? (
            <p className="text-gray-500 text-center py-8">No transactions yet</p>
          ) : (
            <div className="space-y-6">
              {Object.entries(groupedTransactions).map(([date, txs]) => (
                <div key={date}>
                  <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wide mb-3">{date}</h3>
                  <div className="space-y-3">
                    {txs.map((tx) => (
                      <div key={tx.id} className="border border-gray-200 rounded-lg p-4">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <User className="w-4 h-4 text-gray-400" />
                            <span className="font-semibold text-gray-900">{tx.customer_name}</span>
                          </div>
                          <span className="font-bold text-gray-900">
                            ₦{tx.total.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {tx.items.map((item, idx) => (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1 bg-gray-100 text-gray-700 text-sm px-3 py-1 rounded-full"
                            >
                              {item.quantity}x {item.product_name}
                              <span className="text-gray-400">·</span>
                              <span className="text-gray-500">₦{(item.unit_price * item.quantity).toLocaleString()}</span>
                            </span>
                          ))}
                        </div>
                        <p className="text-xs text-gray-400 mt-2">
                          {new Date(tx.created_at).toLocaleTimeString()}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Ledger Entries */}
        <div className="bg-white rounded-xl shadow-md p-6">
          <h2 className="text-xl font-semibold text-gray-900 mb-4">Recent Ledger Entries</h2>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-3 px-4 font-semibold text-gray-600">Account</th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-600">Type</th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-600">Amount</th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-600">Description</th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-600">Date</th>
                </tr>
              </thead>
              <tbody>
                {ledgerEntries.map((entry) => (
                  <tr key={entry.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-3 px-4 font-medium">{entry.account_id}</td>
                    <td className="py-3 px-4">
                      <span
                        className={twMerge(
                          'px-2 py-1 rounded-full text-xs font-medium',
                          entry.type === 'CREDIT' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                        )}
                      >
                        {entry.type}
                      </span>
                    </td>
                    <td className="py-3 px-4">₦{entry.amount.toLocaleString('en-NG', { minimumFractionDigits: 2 })}</td>
                    <td className="py-3 px-4 text-gray-600">{entry.description}</td>
                    <td className="py-3 px-4 text-gray-500 text-sm">
                      {new Date(entry.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
                {ledgerEntries.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-gray-500">
                      No ledger entries yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}