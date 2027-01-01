'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Button, PageSkeleton } from '@/components/Loading';
import { BarChart3 } from 'lucide-react';
type Report = {
  revenue: number;
  refunds: number;
  cost: number;
  gross_profit: number | null;
  transaction_count: number;
  expenses: number;
  outstanding_credit: number;
  overdue_credit: number;
  credit_collected: number;
  bad_debt: number;
  restock_received: number;
  restock_paid: number;
  restock_payable: number;
  inventory_value: number;
  stock_units: number;
  low_stock: number;
  out_of_stock: number;
  accounts: Record<string, number>;
  stock_movements: Record<string, number>;
  monthly_revenue: { month: string; revenue: number }[];
  top_products: { product_name: string; revenue: number }[];
  unknown_cost_transactions: number;
  estimated_cost_items: number;
};
const money = (n: number) =>
  `₦${Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export default function ReportsPage() {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const fetchData = useCallback(async (start = '', end = '') => {
    setBusy(true);
    setError('');
    try {
      const params: Record<string, string> = {};
      if (start) params.p_from = `${start}T00:00:00+01:00`;
      if (end)
        params.p_to = new Date(
          new Date(`${end}T00:00:00+01:00`).getTime() + 86400000,
        ).toISOString();
      const { data, error } = await supabase.rpc('get_report_summary', params);
      if (error) throw new Error(error.message);
      setReport(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reports could not load');
    } finally {
      setLoading(false);
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return fetchData();
    });
    return () => {
      active = false;
    };
  }, [fetchData]);
  if (loading) return <PageSkeleton />;
  const cards: [string, string][] = report
    ? [
        ['Net collected revenue', money(report.revenue)],
        [
          'Gross profit',
          report.gross_profit === null
            ? 'Cost data incomplete'
            : money(report.gross_profit),
        ],
        [
          'Profit margin',
          report.gross_profit !== null && report.revenue > 0
            ? `${((report.gross_profit / report.revenue) * 100).toFixed(1)}%`
            : '—',
        ],
        [
          'Average payment / sale',
          report.transaction_count
            ? money(
                (report.revenue + report.refunds) / report.transaction_count,
              )
            : money(0),
        ],
        ['Approved expenses', money(report.expenses)],
        ['Refunds recorded', money(report.refunds)],
        ['Retained balance · current', money(report.accounts.ACC_2B || 0)],
        ['Expense reserve · current', money(report.accounts.ACC_3 || 0)],
        ['Outstanding credit · current', money(report.outstanding_credit)],
        ['Overdue credit · current', money(report.overdue_credit)],
        ['Credit collected', money(report.credit_collected)],
        ['Bad debt · unpaid portion', money(report.bad_debt)],
        ['Restock received', money(report.restock_received)],
        ['Restock paid', money(report.restock_paid)],
        ['Restock payable · current', money(report.restock_payable)],
        ['Inventory value · current', money(report.inventory_value)],
        ['Units in stock · current', String(report.stock_units)],
        ['Low stock products · current', String(report.low_stock)],
        ['Out of stock · current', String(report.out_of_stock)],
        [
          'Units sold / issued',
          String(
            Math.abs(
              (report.stock_movements.sale || 0) +
                (report.stock_movements.credit_sale || 0),
            ),
          ),
        ],
        ['Units received', String(report.stock_movements.restock || 0)],
        ['Units returned to stock', String(report.stock_movements.return || 0)],
        [
          'Stock adjustments · net units',
          String(report.stock_movements.adjustment || 0),
        ],
      ]
    : [];
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-6 flex items-center gap-2">
        <BarChart3 />
        Reports & KPIs
      </h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void fetchData(from, to);
        }}
        className="flex flex-wrap gap-4 items-end mb-6"
      >
        <label>
          From
          <input
            aria-label="Report start date"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="block rounded-lg border p-3 bg-surface"
          />
        </label>
        <label>
          Through
          <input
            aria-label="Report end date"
            type="date"
            min={from || undefined}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="block rounded-lg border p-3 bg-surface"
          />
        </label>
        <Button busy={busy} className="bg-primary text-white rounded-lg p-3">
          Apply dates
        </Button>
      </form>
      <p className="text-sm text-slate-500 mb-4">
        Dates use Lagos time. Current balances and outstanding amounts include
        all dates. Revenue includes partial credit receipts and deducts refunds.
      </p>
      {error && (
        <p role="alert" className="bg-red-50 text-red-700 p-4 rounded-lg mb-4">
          {error}
        </p>
      )}
      {report &&
        (report.estimated_cost_items > 0 ||
          report.unknown_cost_transactions > 0) && (
          <p role="status" className="bg-amber-50 p-4 rounded-lg mb-4">
            Historical costs: {report.estimated_cost_items} estimated item(s),{' '}
            {report.unknown_cost_transactions} transaction(s) with unknown
            costs. Gross profit is unavailable when costs are unknown.
          </p>
        )}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {cards.map(([label, value]) => (
          <div
            key={label}
            className="bg-surface p-5 rounded-xl border border-slate-100"
          >
            <p className="text-sm text-slate-500">{label}</p>
            <p className="text-xl font-semibold mt-2 break-words">{value}</p>
          </div>
        ))}
      </div>
      {report && (
        <div className="grid lg:grid-cols-2 gap-6">
          <section className="bg-surface rounded-xl p-5">
            <h2 className="font-semibold mb-4">Monthly collected revenue</h2>
            {!report.monthly_revenue.length && <p>No sales in this period.</p>}
            {report.monthly_revenue.map((m) => (
              <div
                key={m.month}
                className="py-3 border-b flex flex-wrap justify-between gap-3"
              >
                <span>{m.month}</span>
                <strong>{money(m.revenue)}</strong>
              </div>
            ))}
          </section>
          <section className="bg-surface rounded-xl p-5">
            <h2 className="font-semibold mb-4">
              Top products by collected revenue
            </h2>
            {!report.top_products.length && <p>No sales in this period.</p>}
            {report.top_products.map((p) => (
              <div
                key={p.product_name}
                className="py-3 border-b flex flex-wrap justify-between gap-3"
              >
                <span>{p.product_name}</span>
                <strong>{money(p.revenue)}</strong>
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
