'use client';
import { Button, PageSkeleton } from '@/components/Loading';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { History, User } from 'lucide-react';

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
  creditFor: string | null;
};

export default function HistoryPage() {
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [search, setSearch] = useState('');

  const fetchData = useCallback(async () => {
    try {
      const { data: txRows } = await supabase
        .from('transactions')
        .select('*')
        .throwOnError()
        .order('created_at', { ascending: false })
        .limit(100);

      if (!txRows) return;

      const txIds = txRows.map((t) => t.id);
      if (txIds.length === 0) {
        setTransactions([]);
        return;
      }

      const { data: itemRows } = await supabase
        .from('transaction_items')
        .select('*')
        .throwOnError()
        .in('transaction_id', txIds);

      const creditSaleIds = [
        ...new Set(txRows.map((t) => t.credit_sale_id).filter(Boolean)),
      ];
      const { data: creditRows } = creditSaleIds.length
        ? await supabase
            .from('credit_sales')
            .select('id,credit_sale_items(product_name,quantity)')
            .throwOnError()
            .in('id', creditSaleIds)
        : { data: [] };
      const creditGoods = new Map(
        creditRows?.map((c) => [
          c.id,
          c.credit_sale_items
            .map((i) => `${i.quantity}x ${i.product_name}`)
            .join(', '),
        ]),
      );

      const itemsByTx: Record<string, TransactionItem[]> = {};
      if (itemRows) {
        for (const item of itemRows) {
          if (!itemsByTx[item.transaction_id])
            itemsByTx[item.transaction_id] = [];
          itemsByTx[item.transaction_id].push({
            product_name: item.product_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
          });
        }
      }

      const grouped = txRows.map((tx) => {
        const items = itemsByTx[tx.id] || [];
        const total = Number(
          tx.amount_received ??
            items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0),
        );
        return {
          id: tx.id,
          customer_name: tx.customer_name,
          created_at: tx.created_at,
          items,
          total,
          creditFor:
            tx.source === 'credit_payment'
              ? (creditGoods.get(tx.credit_sale_id) ?? 'a credit sale')
              : null,
        };
      });

      setTransactions(grouped);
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
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      if (!cancelled) await fetchData();
    }
    run();
    const interval = setInterval(run, 10000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [fetchData]);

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

  const filtered = search
    ? transactions.filter(
        (t) =>
          t.customer_name.toLowerCase().includes(search.toLowerCase()) ||
          t.items.some((i) =>
            i.product_name.toLowerCase().includes(search.toLowerCase()),
          ) ||
          t.creditFor?.toLowerCase().includes(search.toLowerCase()),
      )
    : transactions;

  const grouped = groupByDate(filtered);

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
        <History className="w-6 h-6" />
        Purchase History
      </h1>

      <div className="mb-4">
        <input
          type="text"
          placeholder="Search by customer or product..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full max-w-md border border-gray-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {Object.keys(grouped).length === 0 ? (
        <p className="text-gray-500 text-center py-12">No transactions found</p>
      ) : (
        <div className="space-y-6">
          {Object.entries(grouped).map(([date, txs]) => {
            const payments = txs.filter((t) => t.creditFor).length;
            const sales = txs.length - payments;
            const counts = [
              sales && `${sales} sale${sales > 1 ? 's' : ''}`,
              payments &&
                `${payments} credit payment${payments > 1 ? 's' : ''}`,
            ].filter(Boolean);
            const dayTotal = txs.reduce((sum, t) => sum + t.total, 0);
            return (
              <div key={date}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wide">
                    {date}
                  </h3>
                  <span className="text-sm font-semibold text-gray-700">
                    {counts.join(' · ')} · ₦{dayTotal.toLocaleString()}
                  </span>
                </div>
                <div className="space-y-3">
                  {txs.map((tx) => (
                    <div
                      key={tx.id}
                      className="bg-surface border border-gray-200 rounded-lg p-4"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <User className="w-4 h-4 text-gray-400" />
                          <span className="font-semibold text-gray-900">
                            {tx.customer_name}
                          </span>
                        </div>
                        <span className="font-bold text-gray-900">
                          ₦
                          {tx.total.toLocaleString('en-NG', {
                            minimumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {tx.creditFor && (
                          <span className="bg-blue-50 text-blue-700 text-sm px-3 py-1 rounded-full">
                            Credit payment for {tx.creditFor}
                          </span>
                        )}
                        {tx.items.map((item, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 bg-gray-100 text-gray-700 text-sm px-3 py-1 rounded-full"
                          >
                            {item.quantity}x {item.product_name}
                            <span className="text-gray-400">·</span>
                            <span className="text-gray-500">
                              ₦
                              {(
                                item.unit_price * item.quantity
                              ).toLocaleString()}
                            </span>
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
            );
          })}
        </div>
      )}
    </div>
  );
}
