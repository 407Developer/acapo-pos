'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { HandCoins, Pencil, Plus, Users } from 'lucide-react';
import { CustomerDialog } from '@/components/CustomerDialog';
import { Field } from '@/components/Field';
import { Button, PageSkeleton } from '@/components/Loading';
import {
  customerFilter,
  type Customer,
  type CustomerBalance,
} from '@/lib/customers';
import { errorText, formatNaira } from '@/lib/format';
import { supabase } from '@/lib/supabase';

const pageSize = 25;
const actionClass =
  'inline-flex items-center justify-center gap-1 min-h-11 px-3 text-sm font-medium rounded-lg';

async function loadCustomers(search: string, owing: boolean, page: number) {
  let query = supabase.rpc('list_customers', {}, { count: 'exact' });
  if (search) query = query.or(customerFilter(search));
  if (owing) query = query.gt('owed', 0);
  const { data, count, error } = await query
    .order('owed', { ascending: false })
    .order('name')
    .order('id')
    .range(page * pageSize, (page + 1) * pageSize - 1);
  if (error?.code === 'PGRST103') return null;
  if (error) throw error;
  return { customers: data as CustomerBalance[], count: count ?? 0 };
}

export default function CustomersPage() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [owing, setOwing] = useState(false);
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [list, setList] = useState<{
    customers: CustomerBalance[];
    count: number;
  }>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [dialog, setDialog] = useState<{ customer?: Customer }>();
  const [opening, setOpening] = useState('');
  const [editError, setEditError] = useState('');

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
        const result = await loadCustomers(search, owing, page);
        if (!active) return;
        if (!result || (!result.customers.length && page > 0)) {
          setPage(0);
          return;
        }
        setList(result);
        setError('');
      } catch (error) {
        if (active) setError(errorText(error, 'Could not load customers'));
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [search, owing, page, version]);

  const closeDialog = useCallback(() => setDialog(undefined), []);

  async function edit(id: string) {
    setOpening(id);
    setMessage('');
    setEditError('');
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .eq('id', id)
      .single();
    setOpening('');
    if (error) setEditError(errorText(error, 'Could not open this customer'));
    else setDialog({ customer: data });
  }

  if (!list && !error) return <PageSkeleton />;

  const pages = Math.max(1, Math.ceil((list?.count ?? 0) / pageSize));

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Users className="w-6 h-6" />
          Customers
        </h1>
        <Button
          disabled={!!opening}
          onClick={() => setDialog({})}
          className={`${actionClass} bg-primary text-white hover:bg-primary-hover disabled:opacity-50`}
        >
          <Plus className="w-4 h-4" /> Add customer
        </Button>
      </div>

      {message && (
        <p
          role="status"
          className="mb-4 p-3 rounded-lg text-sm bg-green-100 text-green-800"
        >
          {message}
        </p>
      )}

      {editError && (
        <p
          role="alert"
          className="mb-4 p-3 rounded-lg text-sm bg-red-100 text-red-800"
        >
          {editError}
        </p>
      )}

      <div className="bg-surface rounded-xl shadow-md">
        <div className="p-4 space-y-3 border-b border-gray-200">
          <div className="max-w-md">
            <Field
              label="Search"
              type="search"
              placeholder="Name, phone or email"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <label className="inline-flex items-center gap-2 min-h-11 text-sm font-medium text-gray-700">
            <input
              type="checkbox"
              checked={owing}
              onChange={(e) => {
                setOwing(e.target.checked);
                setPage(0);
              }}
              className="w-5 h-5"
            />
            Only customers who owe money
          </label>
        </div>

        {error ? (
          <div className="p-4">
            <p role="alert" className="text-red-700 mb-3">
              {error}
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
            {list?.customers.map((customer) => (
              <li
                key={customer.id}
                className="p-4 grid gap-3 lg:grid-cols-[1fr_auto] lg:items-center"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold break-words">{customer.name}</p>
                  <p className="text-sm text-gray-600 break-words">
                    {[customer.phone, customer.email]
                      .filter(Boolean)
                      .join(' · ') || 'No phone or email'}
                  </p>
                  <p className="text-sm">
                    <span className="font-semibold">
                      Owes {formatNaira(customer.owed)}
                    </span>
                    {customer.overdue > 0 && (
                      <span className="text-red-700 font-medium">
                        {' '}
                        · {formatNaira(customer.overdue)} overdue
                      </span>
                    )}
                    <span className="text-gray-600">
                      {customer.credit_limit === null
                        ? ' · no credit limit'
                        : ` · limit ${formatNaira(customer.credit_limit)}`}
                    </span>
                  </p>
                  {customer.notes && (
                    <p className="text-sm text-gray-600 break-words">
                      Note: {customer.notes}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:flex gap-2">
                  <Link
                    href={`/credit?customer=${customer.id}`}
                    className={`${actionClass} text-blue-700 bg-blue-50 hover:bg-blue-100`}
                  >
                    <HandCoins className="w-4 h-4" /> Credit sales
                  </Link>
                  <Button
                    busy={opening === customer.id}
                    disabled={!!opening}
                    onClick={() => edit(customer.id)}
                    className={`${actionClass} text-gray-700 bg-gray-100 hover:bg-gray-200 disabled:opacity-50`}
                  >
                    <Pencil className="w-4 h-4" /> Edit
                  </Button>
                </div>
              </li>
            ))}
            {!list?.count && (
              <li className="py-8 text-center text-gray-500">
                {search || owing
                  ? 'No customers match this search'
                  : 'No customers yet'}
              </li>
            )}
          </ul>
        )}

        {pages > 1 && !error && (
          <div className="p-4 flex items-center justify-between gap-3 border-t border-gray-200 text-sm">
            <Button
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
              className="border min-h-11 px-4 rounded-lg disabled:opacity-50"
            >
              Previous
            </Button>
            <span>
              Page {page + 1} of {pages} · {list?.count} customers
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

      {dialog && (
        <CustomerDialog
          customer={dialog.customer}
          onClose={closeDialog}
          onSaved={() => {
            setDialog(undefined);
            setMessage('Customer saved');
            setVersion((current) => current + 1);
          }}
        />
      )}
    </div>
  );
}
