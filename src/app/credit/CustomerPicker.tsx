'use client';

import { useEffect, useState } from 'react';
import { CustomerDialog } from '@/components/CustomerDialog';
import { Field } from '@/components/Field';
import { Button } from '@/components/Loading';
import { customerFilter, type CustomerBalance } from '@/lib/customers';
import { errorText, formatNaira } from '@/lib/format';
import { supabase } from '@/lib/supabase';

const linkClass = 'min-h-11 px-3 text-sm font-medium text-blue-700';

function balanceText(customer: CustomerBalance) {
  return [
    customer.phone ?? customer.email,
    `owes ${formatNaira(customer.owed)}`,
    customer.credit_limit !== null &&
      `limit ${formatNaira(customer.credit_limit)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function CustomerPicker({
  customer,
  onChange,
}: {
  customer: CustomerBalance | null;
  onChange: (customer: CustomerBalance | null) => void;
}) {
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<{
    term: string;
    customers: CustomerBalance[];
  }>();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const search = term.trim();

  useEffect(() => {
    if (!search) return;
    let active = true;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase
        .rpc('list_customers')
        .or(customerFilter(search))
        .order('name')
        .order('id')
        .limit(5);
      if (!active) return;
      setError(error ? errorText(error, 'Could not load customers') : '');
      if (!error) setFound({ term: search, customers: data });
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search]);

  function pick(customer: CustomerBalance) {
    setTerm('');
    setFound(undefined);
    onChange(customer);
  }

  async function added(id: string) {
    setAdding(false);
    const { data, error } = await supabase
      .rpc('list_customers')
      .eq('id', id)
      .single();
    if (error) setError(errorText(error, 'Could not load the new customer'));
    else pick(data as CustomerBalance);
  }

  if (customer)
    return (
      <div className="flex items-center justify-between gap-3 border border-gray-300 rounded-lg px-3 py-2">
        <div className="min-w-0">
          <p className="font-medium break-words">{customer.name}</p>
          <p className="text-sm text-gray-600 break-words">
            {balanceText(customer)}
          </p>
        </div>
        <button
          type="button"
          className={linkClass}
          onClick={() => onChange(null)}
        >
          Change
        </button>
      </div>
    );

  return (
    <div>
      <Field
        label="Customer"
        type="search"
        autoComplete="off"
        placeholder="Type a name, phone or email"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-700">
          {error}
        </p>
      )}
      {search && found?.term === search && (
        <ul
          aria-label="Matching customers"
          className="mt-1 border border-gray-200 rounded-lg divide-y divide-gray-100"
        >
          {found.customers.map((match) => (
            <li key={match.id}>
              <button
                type="button"
                onClick={() => pick(match)}
                className="w-full min-h-11 px-3 py-2 text-left hover:bg-gray-50"
              >
                <span className="block font-medium break-words">
                  {match.name}
                </span>
                <span className="block text-sm text-gray-600 break-words">
                  {balanceText(match)}
                </span>
              </button>
            </li>
          ))}
          {!found.customers.length && (
            <li className="px-3 py-2 text-sm text-gray-600">
              No customer matches “{search}”
            </li>
          )}
        </ul>
      )}
      <Button
        type="button"
        className={linkClass}
        onClick={() => setAdding(true)}
      >
        Add a new customer
      </Button>
      {adding && (
        <CustomerDialog
          name={search}
          onClose={() => setAdding(false)}
          onSaved={added}
        />
      )}
    </div>
  );
}
