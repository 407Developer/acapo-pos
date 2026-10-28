'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Button, PageSkeleton } from '@/components/Loading';
import { ClipboardList } from 'lucide-react';
type Entry = {
  id: string;
  actor_id: string | null;
  action: string;
  table_name: string;
  record_id: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  created_at: string;
};
const pageSize = 50;
export default function AuditPage() {
  const [rows, setRows] = useState<Entry[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [table, setTable] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      let query = supabase
        .from('audit_trail')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id');
      if (table) query = query.eq('table_name', table);
      const [events, profiles] = await Promise.all([
        query.range(page * pageSize, (page + 1) * pageSize - 1),
        supabase.from('user_profiles').select('id,full_name'),
      ]);
      if (events.error) throw new Error(events.error.message);
      setRows(events.data || []);
      setNames(
        Object.fromEntries(
          (profiles.data || []).map((p) => [p.id, p.full_name]),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Audit log could not load');
    } finally {
      setLoading(false);
      setBusy(false);
    }
  }, [page, table]);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return load();
    });
    return () => {
      active = false;
    };
  }, [load]);
  if (loading) return <PageSkeleton />;
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold flex gap-2 mb-6">
        <ClipboardList />
        Audit Trail
      </h1>
      <div className="flex flex-wrap gap-3 mb-6">
        <label>
          Record type
          <select
            aria-label="Audit record type"
            value={table}
            onChange={(e) => {
              setTable(e.target.value);
              setPage(0);
            }}
            className="block border rounded-lg p-3 bg-white"
          >
            <option value="">All records</option>
            {[
              'products',
              'accounts',
              'transactions',
              'transaction_items',
              'expenses',
              'approval_requests',
              'credit_sales',
              'credit_payments',
              'vendors',
              'restock_orders',
              'stock_movements',
              'sale_returns',
              'user_profiles',
              'ledger_entries',
            ].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <Button
          busy={busy}
          onClick={load}
          className="border rounded-lg px-4 self-end"
        >
          Refresh
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-red-700 mb-4">
          {error}
        </p>
      )}
      {!rows.length && (
        <p className="p-6 bg-white rounded-xl">No audit events on this page.</p>
      )}
      <div className="space-y-3">
        {rows.map((r) => (
          <article key={r.id} className="bg-white rounded-xl border p-4">
            <p className="font-medium">
              {r.action} · {r.table_name}
            </p>
            <p className="text-sm text-slate-500 mt-1">
              {new Date(r.created_at).toLocaleString()} ·{' '}
              {r.actor_id
                ? names[r.actor_id] || r.actor_id
                : 'System / payment service'}
            </p>
            <details className="mt-3">
              <summary className="cursor-pointer py-2 text-blue-700">
                View change
              </summary>
              <p className="text-xs break-all">Record: {r.record_id}</p>
              <div className="grid lg:grid-cols-2 gap-3 mt-3">
                {[
                  ['Before', r.old_data],
                  ['After', r.new_data],
                ].map(([label, data]) => (
                  <div key={String(label)} className="min-w-0">
                    <p className="font-medium">{String(label)}</p>
                    <pre className="bg-slate-50 p-3 rounded-lg overflow-auto text-xs max-h-72">
                      {JSON.stringify(data, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            </details>
          </article>
        ))}
      </div>
      <div className="flex gap-3 items-center mt-6">
        <Button
          disabled={busy || page === 0}
          onClick={() => setPage(page - 1)}
          className="border rounded-lg px-4"
        >
          Previous
        </Button>
        <span>Page {page + 1}</span>
        <Button
          disabled={busy || rows.length < pageSize}
          onClick={() => setPage(page + 1)}
          className="border rounded-lg px-4"
        >
          Next
        </Button>
      </div>
    </div>
  );
}
