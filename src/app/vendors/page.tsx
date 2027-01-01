'use client';
import { Button, PageSkeleton } from '@/components/Loading';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import {
  Store,
  Plus,
  Edit2,
  Trash2,
  X,
  Landmark,
  CheckCircle,
} from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { apiFetch } from '@/lib/api-client';

type Vendor = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  bank_name: string | null;
  bank_code: string | null;
  account_number: string | null;
  account_name: string | null;
  notes: string | null;
};

type Bank = { name: string; code: string };

const emptyForm = {
  name: '',
  phone: '',
  email: '',
  bank_code: '',
  bank_name: '',
  account_number: '',
  account_name: '',
  notes: '',
};

export default function VendorsPage() {
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [banksError, setBanksError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [resolving, setResolving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fetchVendors = useCallback(async () => {
    try {
      const { data } = await supabase
        .from('vendors')
        .select('*')
        .throwOnError()
        .order('name');
      if (data) setVendors(data);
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
    async function run() {
      await fetchVendors();
      try {
        const res = await apiFetch('/api/paystack/banks');
        const result = await res.json();
        if (res.ok && result.banks) {
          const seen = new Set<string>();
          const uniqueBanks = (result.banks as Bank[]).filter((bank) => {
            if (seen.has(bank.code)) return false;
            seen.add(bank.code);
            return true;
          });
          setBanks(uniqueBanks);
        } else {
          setBanksError(result.error || 'Could not load bank list');
        }
      } catch {
        setBanksError('Could not load bank list');
      }
    }
    run();
  }, [fetchVendors]);

  function setField(key: keyof typeof emptyForm, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function openForm(vendor?: Vendor) {
    if (vendor) {
      setEditingId(vendor.id);
      setForm({
        name: vendor.name,
        phone: vendor.phone ?? '',
        email: vendor.email ?? '',
        bank_code: vendor.bank_code ?? '',
        bank_name: vendor.bank_name ?? '',
        account_number: vendor.account_number ?? '',
        account_name: vendor.account_name ?? '',
        notes: vendor.notes ?? '',
      });
    } else {
      setEditingId(null);
      setForm(emptyForm);
    }
    setShowForm(true);
  }

  async function resolveName() {
    if (!form.account_number || !form.bank_code) {
      setMessage({
        type: 'error',
        text: 'Enter account number and select a bank first',
      });
      return;
    }
    setResolving(true);
    setMessage(null);
    try {
      const res = await apiFetch('/api/paystack/resolve-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_number: form.account_number,
          bank_code: form.bank_code,
        }),
      });
      const result = await res.json();
      if (!res.ok || result.error) {
        setMessage({
          type: 'error',
          text: result.error || 'Could not resolve account',
        });
      } else {
        setField('account_name', result.account.account_name);
      }
    } catch {
      setMessage({ type: 'error', text: 'Could not resolve account' });
    }
    setResolving(false);
  }

  async function handleSave() {
    if (!form.name.trim()) {
      setMessage({ type: 'error', text: 'Vendor name is required' });
      return;
    }
    setLoading(true);
    setMessage(null);

    const payload = {
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      bank_code: form.bank_code || null,
      bank_name: form.bank_name || null,
      account_number: form.account_number.trim() || null,
      account_name: form.account_name.trim() || null,
      notes: form.notes.trim() || null,
    };

    const { error } = editingId
      ? await supabase.from('vendors').update(payload).eq('id', editingId)
      : await supabase.from('vendors').insert(payload);

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({
        type: 'success',
        text: editingId ? 'Vendor updated' : 'Vendor added',
      });
      setShowForm(false);
      fetchVendors();
    }
    setLoading(false);
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this vendor?')) return;
    setDeletingId(id);
    try {
      const { error } = await supabase.from('vendors').delete().eq('id', id);
      if (error) throw new Error(error.message);
      await fetchVendors();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Delete failed',
      });
    } finally {
      setDeletingId(null);
    }
  }

  const selectedBank = banks.find((b) => b.code === form.bank_code);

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
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Store className="w-6 h-6" />
          Vendors
        </h1>
        <button
          onClick={() => openForm()}
          className="bg-primary text-white px-4 py-2 rounded-lg font-medium flex items-center gap-2 hover:bg-primary-hover"
        >
          <Plus className="w-4 h-4" /> Add Vendor
        </button>
      </div>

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

      {banksError && (
        <div className="mb-4 p-3 rounded-lg text-sm bg-yellow-100 text-yellow-800">
          {banksError} — you can still add a vendor by typing the bank code
          manually.
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-surface rounded-2xl shadow-xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold">
                {editingId ? 'Edit Vendor' : 'Add Vendor'}
              </h3>
              <button
                aria-label="Close form"
                onClick={() => setShowForm(false)}
                className="p-1 hover:bg-gray-100 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                placeholder="Vendor / business name"
                value={form.name}
                onChange={(e) => setField('name', e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Phone"
                  value={form.phone}
                  onChange={(e) => setField('phone', e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={form.email}
                  onChange={(e) => setField('email', e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="border-t border-gray-200 pt-3">
                <p className="text-sm font-medium text-gray-700 mb-2 flex items-center gap-1">
                  <Landmark className="w-4 h-4" /> Settlement bank account
                </p>
                {banks.length > 0 ? (
                  <select
                    value={form.bank_code}
                    onChange={(e) => {
                      const code = e.target.value;
                      const bank = banks.find((b) => b.code === code);
                      setForm((prev) => ({
                        ...prev,
                        bank_code: code,
                        bank_name: bank?.name ?? '',
                      }));
                    }}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Select bank</option>
                    {banks.map((bank) => (
                      <option
                        key={`${bank.code}-${bank.name}`}
                        value={bank.code}
                      >
                        {bank.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Bank name"
                      value={form.bank_name}
                      onChange={(e) => setField('bank_name', e.target.value)}
                      className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <input
                      type="text"
                      placeholder="Bank code (e.g. 058)"
                      value={form.bank_code}
                      onChange={(e) => setField('bank_code', e.target.value)}
                      className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                )}
                <div className="flex gap-2 mt-3">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="Account number"
                    value={form.account_number}
                    onChange={(e) =>
                      setField(
                        'account_number',
                        e.target.value.replace(/\D/g, ''),
                      )
                    }
                    maxLength={10}
                    className="flex-1 border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <Button
                    busy={resolving}
                    onClick={resolveName}
                    disabled={resolving}
                    className="px-3 py-2 bg-secondary text-white rounded-lg text-sm font-medium hover:bg-secondary-hover disabled:opacity-50"
                  >
                    {resolving ? 'Checking...' : 'Verify'}
                  </Button>
                </div>
                <div className="relative mt-3">
                  <input
                    type="text"
                    placeholder="Account name (auto-filled)"
                    value={form.account_name}
                    onChange={(e) => setField('account_name', e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 pr-9 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {form.account_name && (
                    <CheckCircle className="w-5 h-5 text-green-500 absolute right-3 top-1/2 -translate-y-1/2" />
                  )}
                </div>
                {selectedBank && (
                  <p className="text-xs text-gray-500 mt-1">
                    {selectedBank.name}
                  </p>
                )}
              </div>

              <input
                type="text"
                placeholder="Notes (optional)"
                value={form.notes}
                onChange={(e) => setField('notes', e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              <Button
                busy={loading}
                onClick={handleSave}
                disabled={loading}
                className="w-full bg-primary text-white py-2.5 rounded-lg font-medium hover:bg-primary-hover disabled:opacity-50"
              >
                {loading ? 'Saving...' : 'Save Vendor'}
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="bg-surface rounded-xl shadow-md overflow-x-auto">
        <table className="w-full min-w-[700px]">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50">
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Vendor
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Contact
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Bank Account
              </th>
              <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {vendors.map((vendor) => (
              <tr
                key={vendor.id}
                className="border-b border-gray-100 hover:bg-gray-50"
              >
                <td className="py-3 px-4 font-medium">
                  {vendor.name}
                  {vendor.notes && (
                    <p className="text-xs text-gray-400">{vendor.notes}</p>
                  )}
                </td>
                <td className="py-3 px-4 text-gray-600 text-sm">
                  {vendor.phone || '—'}
                  {vendor.email && (
                    <p className="text-xs text-gray-400">{vendor.email}</p>
                  )}
                </td>
                <td className="py-3 px-4 text-sm">
                  {vendor.account_number ? (
                    <>
                      <p className="font-mono">{vendor.account_number}</p>
                      <p className="text-xs text-gray-500">
                        {vendor.bank_name} ·{' '}
                        {vendor.account_name || 'unverified'}
                      </p>
                    </>
                  ) : (
                    <span className="text-gray-400">Not set</span>
                  )}
                </td>
                <td className="py-3 px-4 text-center">
                  <button
                    aria-label={`Edit ${vendor.name}`}
                    onClick={() => openForm(vendor)}
                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <Button
                    busy={deletingId === vendor.id}
                    aria-label={`Delete ${vendor.name}`}
                    onClick={() => handleDelete(vendor.id)}
                    className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded ml-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </td>
              </tr>
            ))}
            {vendors.length === 0 && (
              <tr>
                <td colSpan={4} className="py-8 text-center text-gray-500">
                  No vendors yet. Add your first supplier.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
