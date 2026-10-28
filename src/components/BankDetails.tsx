'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { Button } from './Loading';
export type BankDetailsValue = {
  bank_code: string;
  account_number: string;
  account_name: string;
};
export default function BankDetails({
  value,
  onChange,
}: {
  value: BankDetailsValue;
  onChange: (value: BankDetailsValue) => void;
}) {
  const [banks, setBanks] = useState<{ code: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    apiFetch('/api/paystack/banks')
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error);
        setBanks(data.banks);
      })
      .catch((e) => setError(e.message));
  }, []);
  async function resolve() {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/api/paystack/resolve-account', {
        method: 'POST',
        body: JSON.stringify(value),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onChange({ ...value, account_name: data.account.account_name });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Account lookup failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-red-700 text-sm">
          {error}
        </p>
      )}
      <label className="block">
        Payee bank
        <select
          aria-label="Payee bank"
          value={value.bank_code}
          onChange={(e) =>
            onChange({ ...value, bank_code: e.target.value, account_name: '' })
          }
          className="block border rounded-lg w-full p-3"
        >
          <option value="">Select bank</option>
          {banks.map((b) => (
            <option key={b.code} value={b.code}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        Account number
        <input
          aria-label="Payee account number"
          inputMode="numeric"
          maxLength={10}
          value={value.account_number}
          onChange={(e) =>
            onChange({
              ...value,
              account_number: e.target.value.replace(/\D/g, ''),
              account_name: '',
            })
          }
          className="block border rounded-lg w-full p-3"
        />
      </label>
      <Button
        type="button"
        busy={busy}
        disabled={value.account_number.length !== 10 || !value.bank_code}
        onClick={resolve}
        className="border px-4 py-3 rounded-lg"
      >
        Verify account
      </Button>
      {value.account_name && (
        <p className="text-green-700">Verified: {value.account_name}</p>
      )}
    </div>
  );
}
