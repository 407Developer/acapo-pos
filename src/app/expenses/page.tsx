'use client';
import { Button, PageSkeleton } from '@/components/Loading';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useOrganization } from '@/lib/use-organization';
import { AlertCircle } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import BankDetails, { type BankDetailsValue } from '@/components/BankDetails';

type Expense = {
  id: string;
  category: string;
  description: string;
  amount: number;
  is_loan_from_acc2b: boolean;
  created_at: string;
};

export default function ExpensesPage() {
  const organization = useOrganization();
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [loading, setLoading] = useState(false);
  const [useBank, setUseBank] = useState(false);
  const [bank, setBank] = useState<BankDetailsValue>({
    bank_code: '',
    account_number: '',
    account_name: '',
  });
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    fetchExpenses();
  }, []);

  async function fetchExpenses() {
    try {
      const { data } = await supabase
        .from('expenses')
        .select('*')
        .throwOnError()
        .order('created_at', { ascending: false })
        .limit(50);
      if (data) setExpenses(data);
    } catch (error) {
      setPageError(
        error instanceof Error
          ? error.message
          : String(
              error && typeof error === 'object' && 'message' in error
                ? error.message
                : 'Could not load this page',
            ),
      );
    } finally {
      setPageLoading(false);
    }
  }

  async function handleExpense() {
    const amt = parseFloat(amount);
    if (!category || !description || isNaN(amt) || amt <= 0) {
      setMessage({
        type: 'error',
        text: 'All fields are required with valid values',
      });
      return;
    }

    setLoading(true);
    setMessage(null);

    if (useBank && !bank.account_name) {
      setMessage({
        type: 'error',
        text: 'Verify the payee account before submitting.',
      });
      setLoading(false);
      return;
    }
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { error } = await supabase.from('approval_requests').insert({
      requested_by: user?.id,
      type: 'expense',
      source_account: 'ACC_3',
      category,
      description,
      amount: amt,
      ...(useBank ? { ...bank, payee_name: bank.account_name } : {}),
    });

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({
        type: 'success',
        text: 'Expense submitted for approval. Funds are deducted when payment is approved.',
      });
      setCategory('');
      setDescription('');
      setAmount('');
      setBank({ bank_code: '', account_number: '', account_name: '' });
      setUseBank(false);
      fetchExpenses();
    }
    setLoading(false);
  }

  const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);

  if (pageLoading) return <PageSkeleton />;
  if (pageError)
    return (
      <div className="p-6">
        <p role="alert" className="text-red-700 mb-4">
          {pageError}
        </p>
        <Button
          className="border p-3 rounded-lg"
          onClick={() => window.location.reload()}
        >
          Retry loading
        </Button>
      </div>
    );
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
        <AlertCircle className="w-6 h-6" />
        Expenses
      </h1>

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

      {/* Expense Form */}
      <div className="bg-surface rounded-xl shadow-md p-6 mb-6 max-w-2xl">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">
          Request Expense Payment
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
          <input
            type="text"
            placeholder="Category (e.g. Rent, Fuel)"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="text"
            placeholder="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="number"
            min="0"
            step="0.01"
            placeholder="Amount (₦)"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        {organization?.online_payments && (
          <label className="flex items-center gap-3 mb-4">
            <input
              type="checkbox"
              checked={useBank}
              onChange={(e) => setUseBank(e.target.checked)}
            />
            Pay via Paystack after approval
          </label>
        )}
        {useBank && (
          <div className="mb-4">
            <BankDetails value={bank} onChange={setBank} />
          </div>
        )}
        <Button
          busy={loading}
          onClick={handleExpense}
          disabled={loading}
          className={twMerge(
            'bg-warning text-white px-6 py-2.5 rounded-lg font-medium hover:bg-warning-hover disabled:opacity-50',
          )}
        >
          {loading ? 'Recording...' : 'Record Expense'}
        </Button>
      </div>

      {/* Summary */}
      <div className="bg-surface rounded-xl shadow-md p-5 mb-6 max-w-2xl">
        <p className="text-sm text-gray-500">Total Expenses (Recent)</p>
        <p className="text-2xl font-bold text-orange-600">
          ₦{totalExpenses.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
        </p>
      </div>

      {/* Expense List */}
      <div className="bg-surface rounded-xl shadow-md overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50">
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Category
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Description
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Amount
              </th>
              <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">
                Loan
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Date
              </th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((expense) => (
              <tr
                key={expense.id}
                className="border-b border-gray-100 hover:bg-gray-50"
              >
                <td className="py-3 px-4 font-medium">{expense.category}</td>
                <td className="py-3 px-4 text-gray-600">
                  {expense.description}
                </td>
                <td className="py-3 px-4 text-right font-semibold">
                  ₦{expense.amount.toLocaleString()}
                </td>
                <td className="py-3 px-4 text-center">
                  {expense.is_loan_from_acc2b && (
                    <span className="px-2 py-1 bg-yellow-100 text-yellow-800 rounded-full text-xs font-medium">
                      ACC_2B
                    </span>
                  )}
                </td>
                <td className="py-3 px-4 text-gray-500 text-sm">
                  {new Date(expense.created_at).toLocaleDateString()}
                </td>
              </tr>
            ))}
            {expenses.length === 0 && (
              <tr>
                <td colSpan={5} className="py-8 text-center text-gray-500">
                  No expenses recorded yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
