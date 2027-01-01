'use client';

import { useCallback, useEffect, useState } from 'react';
import { ClipboardList, Download } from 'lucide-react';
import { Button, PageSkeleton } from '@/components/Loading';
import { fieldClass } from '@/components/Field';
import {
  activities,
  actorName,
  auditCsv,
  entryLines,
  entryTitle,
  eventNote,
  eventTitle,
  type AuditEvent,
} from '@/lib/audit';
import {
  errorText,
  formatDateTime,
  lagosDayStart,
  lagosToday,
} from '@/lib/format';
import { supabase } from '@/lib/supabase';

const pageSize = 25;
const exportSize = 200;

type Filters = { from: string; to: string; actor: string; kind: string };

async function loadEvents(filters: Filters, limit: number, offset: number) {
  const { data } = await supabase
    .rpc('get_audit_events', {
      p_from: lagosDayStart(filters.from),
      p_to: lagosDayStart(filters.to, 1),
      p_actor: filters.actor || null,
      p_kind: filters.kind || null,
      p_limit: limit,
      p_offset: offset,
    })
    .throwOnError();
  return data as { total: number; events: AuditEvent[] };
}

async function loadAll(filters: Filters) {
  const events = new Map<string, AuditEvent>();
  for (let offset = 0; ; offset += exportSize) {
    const batch = await loadEvents(filters, exportSize, offset);
    for (const event of batch.events)
      events.set(event.at + event.actor_id, event);
    if (offset + exportSize >= batch.total) return [...events.values()];
  }
}

export default function AuditPage() {
  const [filters, setFilters] = useState(() => ({
    from: lagosToday(-29),
    to: lagosToday(),
    actor: '',
    kind: '',
  }));
  const [page, setPage] = useState(0);
  const [loaded, setLoaded] = useState<Awaited<
    ReturnType<typeof loadEvents>
  > | null>(null);
  const [staff, setStaff] = useState<{ id: string; full_name: string }[]>([]);
  const [busy, setBusy] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  const change = useCallback((values: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...values }));
    setPage(0);
  }, []);

  const datesChosen = Boolean(filters.from && filters.to);
  const result = datesChosen ? loaded : null;

  useEffect(() => {
    if (!filters.from || !filters.to) return;
    let active = true;
    async function load() {
      setBusy(true);
      setError('');
      try {
        const next = await loadEvents(filters, pageSize, page * pageSize);
        if (active) setLoaded(next);
      } catch (e) {
        if (active) {
          setLoaded(null);
          setError(errorText(e, 'The audit trail could not load'));
        }
      } finally {
        if (active) setBusy(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [filters, page, refresh]);

  useEffect(() => {
    supabase
      .from('user_profiles')
      .select('id,full_name')
      .order('full_name')
      .then(({ data }) => setStaff(data ?? []));
  }, []);

  async function exportCsv() {
    setExporting(true);
    setError('');
    try {
      const csv = auditCsv(await loadAll(filters));
      const url = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `audit-${filters.from}-to-${filters.to}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(errorText(e, 'The export did not finish'));
    } finally {
      setExporting(false);
    }
  }

  if (error === 'Not authorized')
    return (
      <div className="p-4 sm:p-6">
        <h1 className="text-2xl font-bold mb-4">Audit Trail</h1>
        <p className="bg-surface rounded-xl p-6">
          Only managers and admins can see the audit trail.
        </p>
      </div>
    );
  if (datesChosen && !result && busy) return <PageSkeleton />;

  const total = result?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <ClipboardList />
          Audit Trail
        </h1>
        <Button
          busy={exporting}
          disabled={!total}
          onClick={exportCsv}
          className="inline-flex items-center gap-2 min-h-11 border rounded-lg px-4 bg-surface disabled:opacity-50"
        >
          <Download className="size-4" />
          Export CSV
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4 items-end">
        <label className="text-sm font-medium text-gray-700">
          From
          <input
            type="date"
            value={filters.from}
            max={filters.to}
            onChange={(e) => change({ from: e.target.value })}
            className={fieldClass}
          />
        </label>
        <label className="text-sm font-medium text-gray-700">
          To
          <input
            type="date"
            value={filters.to}
            min={filters.from}
            onChange={(e) => change({ to: e.target.value })}
            className={fieldClass}
          />
        </label>
        <label className="text-sm font-medium text-gray-700">
          Staff
          <select
            value={filters.actor}
            onChange={(e) => change({ actor: e.target.value })}
            className={fieldClass}
          >
            <option value="">Everyone</option>
            {staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.full_name}
              </option>
            ))}
            <option value="system">System or online payment</option>
          </select>
        </label>
        <label className="text-sm font-medium text-gray-700">
          Activity
          <select
            value={filters.kind}
            onChange={(e) => change({ kind: e.target.value })}
            className={fieldClass}
          >
            <option value="">All activity</option>
            {Object.entries(activities).map(([kind, name]) => (
              <option key={kind} value={kind}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <Button
          busy={busy && datesChosen}
          disabled={!datesChosen}
          onClick={() => setRefresh((n) => n + 1)}
          className="col-span-2 lg:col-span-1 min-h-11 border rounded-lg px-4 bg-surface"
        >
          Refresh
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-red-700 mb-4">
          {error}
        </p>
      )}
      {!datesChosen && (
        <p className="p-6 bg-surface rounded-xl">
          Choose both dates to see the audit trail.
        </p>
      )}
      {result && !total && (
        <p className="p-6 bg-surface rounded-xl">
          Nothing happened in this period with these filters.
        </p>
      )}

      <ul className="space-y-3">
        {result?.events.map((event) => {
          const note = eventNote(event);
          return (
            <li
              key={event.at + event.actor_id}
              className="bg-surface rounded-xl border p-4"
            >
              <p className="font-medium break-words">{eventTitle(event)}</p>
              <p className="text-sm text-slate-500 mt-1">
                {formatDateTime(event.at)} · {actorName(event)} ·{' '}
                {activities[event.kind] ?? event.kind}
              </p>
              {note && (
                <p className="text-sm text-slate-700 mt-1 break-words">
                  Note: {note}
                </p>
              )}
              {event.kind !== 'access' && (
                <details className="mt-2">
                  <summary className="cursor-pointer py-2 text-sm text-blue-700">
                    Show what changed
                  </summary>
                  <ul className="grid gap-3 mt-2 lg:grid-cols-2">
                    {event.entries.map((entry) => (
                      <li
                        key={entry.id}
                        className="min-w-0 rounded-lg bg-slate-50 p-3 text-sm break-words"
                      >
                        <p className="font-medium">{entryTitle(entry)}</p>
                        {entryLines(entry).map((line) => (
                          <p key={line} className="text-slate-600">
                            {line}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>

      {total > 0 && (
        <div className="flex flex-wrap gap-3 items-center justify-between mt-6">
          <Button
            disabled={busy || page === 0}
            onClick={() => setPage(page - 1)}
            className="border min-h-11 px-4 rounded-lg disabled:opacity-50"
          >
            Previous
          </Button>
          <span className="text-sm">
            Page {page + 1} of {pages} · {total.toLocaleString()}{' '}
            {total === 1 ? 'event' : 'events'}
          </span>
          <Button
            disabled={busy || page + 1 >= pages}
            onClick={() => setPage(page + 1)}
            className="border min-h-11 px-4 rounded-lg disabled:opacity-50"
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
