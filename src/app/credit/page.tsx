'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Clock,
  CheckCircle,
  FileText,
  HandCoins,
  Link2,
  Pencil,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { CustomerDialog } from '@/components/CustomerDialog';
import { Button, PageSkeleton } from '@/components/Loading';
import { apiFetch } from '@/lib/api-client';
import {
  errorText,
  formatDateTime,
  formatDay,
  formatNaira,
  lagosToday,
} from '@/lib/format';
import { searchFilter } from '@/lib/search';
import { supabase } from '@/lib/supabase';
import { useOrganization } from '@/lib/use-organization';
import { useRole } from '@/lib/use-role';
import {
  balance,
  filters,
  keptQuantity,
  saleState,
  type CreditSale,
  type Filter,
} from './credit-sale';
import { EditSaleDialog } from './EditSaleDialog';
import { fieldClass } from '@/components/Field';
import { PaymentDialog } from './PaymentDialog';
import { downloadInvoice, invoiceTitle } from './invoice';
import { RecordCreditForm } from './RecordCreditForm';
import { ReturnDialog } from './ReturnDialog';
import { WriteOffDialog } from './WriteOffDialog';

const pageSize = 25;
const saleColumns = '*, customers(*), credit_sale_items(*, credit_returns(*))';

const badges = {
  outstanding: 'bg-yellow-100 text-yellow-800',
  overdue: 'bg-red-100 text-red-800',
  paid: 'bg-green-100 text-green-800',
  written_off: 'bg-gray-200 text-gray-700',
  returned: 'bg-blue-100 text-blue-800',
};

const actionClass =
  'inline-flex items-center justify-center gap-1 min-h-11 px-3 text-sm font-medium rounded-lg disabled:opacity-50';

type OpenDialog = {
  kind: 'payment' | 'edit' | 'email' | 'return' | 'write-off';
  sale: CreditSale;
};

async function loadSales(
  filter: Filter,
  search: string,
  page: number,
  customerId: string | null,
) {
  let query = supabase
    .from('credit_sales')
    .select(saleColumns, { count: 'exact' });
  if (customerId) query = query.eq('customer_id', customerId);
  if (filter === 'overdue')
    query = query.eq('status', 'outstanding').lt('due_date', lagosToday());
  else if (filter !== 'all') query = query.eq('status', filter);
  if (search)
    query = query.or(
      searchFilter(
        ['customer_name', 'customer_email', 'product_name', 'notes'],
        search,
      ),
    );
  const { data, count, error } = await query
    .order(filter === 'overdue' ? 'due_date' : 'created_at', {
      ascending: filter === 'overdue',
    })
    .order('id')
    .range(page * pageSize, (page + 1) * pageSize - 1);
  if (error?.code === 'PGRST103') return null;
  if (error) throw error;
  return { sales: data as CreditSale[], count: count ?? 0 };
}

export default function CreditPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CreditSales />
    </Suspense>
  );
}

function CreditSales() {
  const customerId = useSearchParams().get('customer');
  const { isManager } = useRole();
  const organization = useOrganization();
  const [filter, setFilter] = useState<Filter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [list, setList] = useState<{ sales: CreditSale[]; count: number }>();
  const [totals, setTotals] = useState<Record<string, number>>();
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [listError, setListError] = useState('');
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [opening, setOpening] = useState('');
  const [linkBusyId, setLinkBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
    link?: string;
  } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await loadSales(filter, search, page, customerId);
        if (!active) return;
        if (!result || (!result.sales.length && page > 0)) {
          setPage(0);
          return;
        }
        setList(result);
        setListError('');
      } catch (error) {
        if (active)
          setListError(errorText(error, 'Could not load credit sales'));
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [filter, search, page, version, customerId]);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await supabase.rpc('get_report_summary');
      if (!active) return;
      setTotals(error ? undefined : data);
      setTotalsFailed(Boolean(error));
    }
    load();
    return () => {
      active = false;
    };
  }, [version]);

  const closeDialog = useCallback(() => setDialog(null), []);

  async function loadSale(action: string, { id }: CreditSale) {
    if (opening) return;
    setOpening(`${action} ${id}`);
    setMessage(null);
    const { data, error } = await supabase
      .from('credit_sales')
      .select(saleColumns)
      .eq('id', id)
      .single();
    setOpening('');
    if (error)
      setMessage({
        type: 'error',
        text: errorText(error, 'Could not open this credit sale'),
      });
    return data as CreditSale | null | undefined;
  }

  async function openDialog(kind: OpenDialog['kind'], listed: CreditSale) {
    const sale = await loadSale(kind, listed);
    if (!sale) return;
    if (kind === 'return' && !sale.credit_sale_items.some(keptQuantity)) {
      setMessage({ type: 'error', text: 'These goods were already returned' });
      setVersion((current) => current + 1);
    } else setDialog({ kind, sale });
  }

  function saved(text: string) {
    setDialog(null);
    setMessage({ type: 'success', text });
    setVersion((current) => current + 1);
  }

  async function createPaymentLink(sale: CreditSale) {
    if (!sale.customer_email) {
      return openDialog('email', sale);
    }
    setLinkBusyId(sale.id);
    setMessage(null);
    try {
      const res = await apiFetch('/api/paystack/payment-link', {
        method: 'POST',
        body: JSON.stringify({ credit_sale_id: sale.id }),
      });
      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error);
      const copied = await navigator.clipboard
        ?.writeText(result.authorization_url)
        .then(
          () => true,
          () => false,
        );
      setMessage({
        type: 'success',
        text: copied
          ? `Payment link for ${sale.customer_name} copied.`
          : `Payment link for ${sale.customer_name}:`,
        link: result.authorization_url,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: errorText(error, '') || 'Could not create payment link',
      });
    } finally {
      setLinkBusyId(null);
    }
  }

  async function invoice(listed: CreditSale) {
    const sale = await loadSale('invoice', listed);
    if (!sale) return;
    try {
      await downloadInvoice(sale);
    } catch (error) {
      setMessage({
        type: 'error',
        text: errorText(error, 'Could not create the PDF'),
      });
    }
  }

  if (!list && !listError) return <PageSkeleton />;

  const pages = Math.max(1, Math.ceil((list?.count ?? 0) / pageSize));

  return (
    <div className="p-4 sm:p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
        <HandCoins className="w-6 h-6" />
        Credit Sales (Debtors)
      </h1>

      {message && (
        <div
          role={message.type === 'error' ? 'alert' : 'status'}
          className={twMerge(
            'sticky top-20 lg:top-4 z-30 mb-4 p-3 rounded-lg text-sm shadow-md flex items-start gap-3',
            message.type === 'success'
              ? 'bg-green-100 text-green-800'
              : 'bg-red-100 text-red-800',
          )}
        >
          <div className="flex-1 min-w-0">
            {message.text}
            {message.link && (
              <a
                href={message.link}
                target="_blank"
                rel="noreferrer"
                className="block mt-1 underline break-all"
              >
                {message.link}
              </a>
            )}
          </div>
          <button
            type="button"
            aria-label="Close message"
            onClick={() => setMessage(null)}
            className="-m-2 min-h-11 min-w-11 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
        {[
          ['Outstanding', 'outstanding_credit', 'text-yellow-600'],
          ['Overdue', 'overdue_credit', 'text-red-600'],
          ['Collected', 'credit_collected', 'text-green-600'],
          ['Bad debt (written off)', 'bad_debt', 'text-gray-700'],
        ].map(([label, key, color]) => (
          <div key={key} className="bg-surface rounded-xl shadow-md p-4">
            <dt className="text-sm text-gray-500">{label}</dt>
            <dd
              className={twMerge(
                'text-lg sm:text-2xl font-bold break-words',
                color,
              )}
            >
              {totals ? formatNaira(totals[key]) : '—'}
            </dd>
          </div>
        ))}
      </dl>

      {totalsFailed && (
        <p role="alert" className="mb-6 text-sm text-red-700">
          Could not load the totals. Refresh the page.
        </p>
      )}

      <RecordCreditForm
        version={version}
        onSubmit={() => setMessage(null)}
        onRecorded={() =>
          saved('Credit sale recorded — goods released, awaiting payment')
        }
      />

      <div className="bg-surface rounded-xl shadow-md">
        <div className="p-4 space-y-3 border-b border-gray-200">
          {customerId && (
            <p className="flex flex-wrap items-center gap-x-3 text-sm">
              Showing only {list?.sales[0]?.customer_name ?? 'one customer'}
              <Link
                href="/credit"
                className="inline-flex items-center min-h-11 font-medium text-blue-700"
              >
                Show all customers
              </Link>
            </p>
          )}
          <label className="block text-sm font-medium text-gray-700 max-w-md">
            Search
            <input
              type="search"
              placeholder="Customer, email, product or note"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className={fieldClass}
            />
          </label>
          <div
            role="group"
            aria-label="Filter by status"
            className="flex flex-wrap gap-2"
          >
            {(Object.keys(filters) as Filter[]).map((key) => (
              <button
                key={key}
                aria-pressed={filter === key}
                onClick={() => {
                  setFilter(key);
                  setPage(0);
                }}
                className={twMerge(
                  'min-h-11 px-4 rounded-full text-sm font-medium',
                  filter === key
                    ? 'bg-primary text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
                )}
              >
                {filters[key]}
              </button>
            ))}
          </div>
        </div>

        {listError ? (
          <div className="p-4">
            <p role="alert" className="text-red-700 mb-3">
              {listError}
            </p>
            <Button
              className="border min-h-11 px-4 rounded-lg"
              onClick={() => setVersion((current) => current + 1)}
            >
              Retry loading
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {list?.sales.map((sale) => {
              const state = saleState(sale);
              return (
                <li
                  key={sale.id}
                  className="p-4 grid gap-3 lg:grid-cols-[1fr_auto] lg:items-center"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold break-words">
                        {sale.customer_name}
                      </span>
                      <span
                        className={twMerge(
                          'px-2 py-1 rounded-full text-xs font-medium',
                          badges[state],
                        )}
                      >
                        {filters[state]}
                      </span>
                    </p>
                    <p className="text-sm text-gray-600">
                      {formatDateTime(sale.created_at)}
                    </p>
                    <ul className="text-sm text-gray-600">
                      {sale.credit_sale_items.map((item) => (
                        <li key={item.id} className="break-words">
                          {item.quantity} × {item.product_name}
                          {keptQuantity(item) < item.quantity &&
                            ` (${item.quantity - keptQuantity(item)} returned)`}
                        </li>
                      ))}
                    </ul>
                    <p className="text-sm">
                      <span className="font-semibold">
                        {formatNaira(sale.total_amount)}
                      </span>{' '}
                      <span className="text-gray-600">
                        · paid {formatNaira(sale.amount_paid)}
                        {balance(sale) > 0 &&
                          ` · ${sale.status === 'written_off' ? 'written off' : 'owed'} ${formatNaira(balance(sale))}`}
                      </span>
                    </p>
                    <p
                      className={twMerge(
                        'text-sm text-gray-600',
                        state === 'overdue' && 'text-red-700 font-medium',
                      )}
                    >
                      {sale.due_date
                        ? `Due ${formatDay(sale.due_date)}`
                        : 'No due date'}
                    </p>
                    {sale.notes && (
                      <p className="text-sm text-gray-600 break-words">
                        Note: {sale.notes}
                      </p>
                    )}
                    {sale.write_off_reason && (
                      <p className="text-sm text-gray-600 break-words">
                        Written off: {sale.write_off_reason}
                      </p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
                    {sale.status === 'outstanding' ? (
                      <>
                        <Button
                          busy={opening === `payment ${sale.id}`}
                          onClick={() => openDialog('payment', sale)}
                          className={twMerge(
                            actionClass,
                            'text-green-700 bg-green-50 hover:bg-green-100',
                          )}
                        >
                          <CheckCircle className="w-4 h-4" /> Record payment
                        </Button>
                        {organization?.online_payments && (
                          <Button
                            busy={
                              linkBusyId === sale.id ||
                              opening === `email ${sale.id}`
                            }
                            onClick={() => createPaymentLink(sale)}
                            className={twMerge(
                              actionClass,
                              'text-blue-700 bg-blue-50 hover:bg-blue-100',
                            )}
                          >
                            <Link2 className="w-4 h-4" /> Payment link
                          </Button>
                        )}
                      </>
                    ) : (
                      <Button
                        busy={opening === `payment ${sale.id}`}
                        onClick={() => openDialog('payment', sale)}
                        className={twMerge(
                          actionClass,
                          'text-blue-700 bg-blue-50 hover:bg-blue-100',
                        )}
                      >
                        <Clock className="w-4 h-4" /> Payment history
                      </Button>
                    )}
                    <Button
                      busy={opening === `edit ${sale.id}`}
                      onClick={() => openDialog('edit', sale)}
                      className={twMerge(
                        actionClass,
                        'text-gray-700 bg-gray-100 hover:bg-gray-200',
                      )}
                    >
                      <Pencil className="w-4 h-4" /> Edit
                    </Button>
                    <Button
                      busy={opening === `invoice ${sale.id}`}
                      onClick={() => invoice(sale)}
                      className={twMerge(
                        actionClass,
                        'text-gray-700 bg-gray-100 hover:bg-gray-200',
                      )}
                    >
                      <FileText className="w-4 h-4" />
                      {invoiceTitle(sale) === 'INVOICE' ? 'Invoice' : 'Receipt'}
                    </Button>
                    {isManager &&
                      sale.status !== 'written_off' &&
                      sale.status !== 'returned' && (
                        <Button
                          busy={opening === `return ${sale.id}`}
                          onClick={() => openDialog('return', sale)}
                          className={twMerge(
                            actionClass,
                            'text-gray-700 bg-gray-100 hover:bg-gray-200',
                          )}
                        >
                          <Undo2 className="w-4 h-4" /> Return goods
                        </Button>
                      )}
                    {isManager && sale.status === 'outstanding' && (
                      <Button
                        busy={opening === `write-off ${sale.id}`}
                        onClick={() => openDialog('write-off', sale)}
                        className={twMerge(
                          actionClass,
                          'text-red-700 bg-red-50 hover:bg-red-100',
                        )}
                      >
                        <XCircle className="w-4 h-4" /> Write off
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
            {!list?.count && (
              <li className="py-8 text-center text-gray-500">
                {search || filter !== 'all'
                  ? 'No credit sales match this search'
                  : 'No credit sales recorded yet'}
              </li>
            )}
          </ul>
        )}

        {pages > 1 && !listError && (
          <div className="p-4 flex items-center justify-between gap-3 border-t border-gray-200 text-sm">
            <Button
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
              className="border min-h-11 px-4 rounded-lg disabled:opacity-50"
            >
              Previous
            </Button>
            <span>
              Page {page + 1} of {pages} · {list?.count} sales
            </span>
            <Button
              disabled={page + 1 >= pages}
              onClick={() => setPage(page + 1)}
              className="border min-h-11 px-4 rounded-lg disabled:opacity-50"
            >
              Next
            </Button>
          </div>
        )}
      </div>

      {dialog?.kind === 'payment' && (
        <PaymentDialog
          sale={dialog.sale}
          onClose={closeDialog}
          onSaved={() => saved('Payment received and allocated')}
        />
      )}
      {dialog?.kind === 'edit' && (
        <EditSaleDialog
          sale={dialog.sale}
          canChangeDueDate={isManager}
          onClose={closeDialog}
          onSaved={() => saved('Credit sale updated')}
        />
      )}
      {dialog?.kind === 'email' && (
        <CustomerDialog
          customer={dialog.sale.customers}
          reason="Add the customer’s email, then create the payment link again."
          onClose={closeDialog}
          onSaved={() => saved('Customer saved')}
        />
      )}
      {dialog?.kind === 'return' && (
        <ReturnDialog
          sale={dialog.sale}
          onClose={closeDialog}
          onSaved={() => saved('Return recorded')}
        />
      )}
      {dialog?.kind === 'write-off' && (
        <WriteOffDialog
          sale={dialog.sale}
          onClose={closeDialog}
          onSaved={() => saved('Credit sale written off as bad debt')}
        />
      )}
    </div>
  );
}
