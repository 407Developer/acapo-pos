'use client';

import { PageSkeleton } from '@/components/Loading';
import { LoadError, StaleNotice } from '@/components/LoadError';
import { useLiveData } from '@/lib/use-live-data';
import { supabase } from '@/lib/supabase';
import {
  DollarSign,
  Package,
  TrendingUp,
  AlertCircle,
  History,
} from 'lucide-react';
import { twMerge } from 'tailwind-merge';

type Account = {
  id: string;
  name: string;
  balance: number;
};

type Transaction = {
  id: string;
  customer_name: string;
  created_at: string;
  items: { product_name: string; quantity: number; unit_price: number }[];
  total: number;
};

async function loadDashboard() {
  const localDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const start = new Date(`${localDate}T00:00:00+01:00`).toISOString();
  const end = new Date(new Date(start).getTime() + 86400000).toISOString();
  const [
    { data: accounts },
    { data: credits },
    { data: txRows },
    { data: totals },
  ] = await Promise.all([
    supabase.from('accounts').select('*').throwOnError().order('id'),
    supabase
      .from('credit_sales')
      .select('total_amount,amount_paid')
      .throwOnError()
      .eq('status', 'outstanding'),
    supabase
      .from('transactions')
      .select('*')
      .throwOnError()
      .order('created_at', { ascending: false })
      .limit(5),
    supabase
      .rpc('get_report_summary', { p_from: start, p_to: end })
      .setHeader('saved-as', 'sales-today')
      .throwOnError(),
  ]);
  const { data: itemRows } = await supabase
    .from('transaction_items')
    .select('*')
    .throwOnError()
    .in(
      'transaction_id',
      txRows.map((t) => t.id),
    )
    .setHeader('saved-as', 'recent-items');

  return {
    accounts: accounts as Account[],
    outstandingCredit: credits.reduce(
      (sum, c) => sum + Number(c.total_amount) - Number(c.amount_paid),
      0,
    ),
    recentTx: txRows.map((tx): Transaction => {
      const items = itemRows.filter((item) => item.transaction_id === tx.id);
      return {
        id: tx.id,
        customer_name: tx.customer_name,
        created_at: tx.created_at,
        items,
        total: Number(
          tx.amount_received ??
            items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0),
        ),
      };
    }),
    todaySales: Number(totals?.revenue ?? 0),
    todayCount: Number(totals?.transaction_count ?? 0),
  };
}

export default function DashboardPage() {
  const { data, error } = useLiveData(loadDashboard);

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

  if (!data) return error ? <LoadError message={error} /> : <PageSkeleton />;
  const { accounts, recentTx, todaySales, todayCount, outstandingCredit } =
    data;
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Dashboard</h1>
      {error && <StaleNotice />}

      {/* Account Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {accounts.map((account) => (
          <div key={account.id} className="bg-surface rounded-xl shadow-md p-5">
            <div className="flex items-center gap-3 mb-3">
              <div
                className={twMerge(
                  'p-2 rounded-lg text-white',
                  accountColors[account.id],
                )}
              >
                {accountIcons[account.id]}
              </div>
              <div>
                <h3 className="font-semibold text-gray-900 text-sm">
                  {account.id}
                </h3>
                <p className="text-xs text-gray-500">{account.name}</p>
              </div>
            </div>
            <p className="text-xl font-bold text-gray-900">
              ₦
              {account.balance.toLocaleString('en-NG', {
                minimumFractionDigits: 2,
              })}
            </p>
          </div>
        ))}
      </div>

      {/* Quick Stats */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="bg-surface rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500 mb-1">Today&apos;s Sales</p>
          <p className="text-2xl font-bold text-gray-900">
            ₦{todaySales.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
          </p>
        </div>
        <div className="bg-surface rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500 mb-1">Transactions Today</p>
          <p className="text-2xl font-bold text-gray-900">{todayCount}</p>
        </div>
        <div className="bg-surface rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500 mb-1">Outstanding Credit</p>
          <p className="text-2xl font-bold text-yellow-600">
            ₦
            {outstandingCredit.toLocaleString('en-NG', {
              minimumFractionDigits: 2,
            })}
          </p>
        </div>
        <div className="bg-surface rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500 mb-1">Retained Profit (ACC_2B)</p>
          <p className="text-2xl font-bold text-purple-600">
            ₦
            {(
              accounts.find((a) => a.id === 'ACC_2B')?.balance || 0
            ).toLocaleString('en-NG', {
              minimumFractionDigits: 2,
            })}
          </p>
        </div>
      </div>

      {/* Recent Transactions */}
      <div className="bg-surface rounded-xl shadow-md p-5">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <History className="w-5 h-5" />
          Recent Transactions
        </h2>
        {recentTx.length === 0 ? (
          <p className="text-gray-500 text-center py-6">No transactions yet</p>
        ) : (
          <div className="space-y-3">
            {recentTx.map((tx) => (
              <div
                key={tx.id}
                className="flex items-center justify-between py-2 border-b border-gray-100 last:border-0"
              >
                <div>
                  <p className="font-medium text-gray-900">
                    {tx.customer_name}
                  </p>
                  <p className="text-xs text-gray-500">
                    {tx.items
                      .map((i) => `${i.quantity}x ${i.product_name}`)
                      .join(', ')}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-gray-900">
                    ₦{tx.total.toLocaleString()}
                  </p>
                  <p className="text-xs text-gray-400">
                    {new Date(tx.created_at).toLocaleTimeString()}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
