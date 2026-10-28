'use client';
import { useState } from 'react';
import { Button } from './Loading';
export default function PinVerify({
  onConfirm,
  onCancel,
  title = 'Enter approval PIN',
}: {
  onConfirm: (pin: string) => Promise<void>;
  onCancel: () => void;
  title?: string;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !/^\d{4}$/.test(pin)) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm(pin);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Approval failed');
      setPin('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
    >
      <form
        onSubmit={submit}
        className="bg-white rounded-xl p-6 w-full max-w-sm space-y-4"
      >
        <h2 className="text-lg font-semibold">{title}</h2>
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        <label className="block">
          Your four-digit PIN
          <input
            autoFocus
            aria-label="Approval PIN"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            className="w-full border rounded-lg p-3 mt-1 text-center text-2xl tracking-widest"
          />
        </label>
        <div className="flex gap-3">
          <Button
            busy={busy}
            disabled={pin.length !== 4}
            className="flex-1 bg-blue-600 text-white rounded-lg p-3"
          >
            Confirm
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="flex-1 border rounded-lg p-3"
          >
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}
