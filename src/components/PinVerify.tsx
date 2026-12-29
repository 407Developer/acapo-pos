'use client';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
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
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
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
    <Dialog title={title} busy={busy} error={error} onClose={onCancel}>
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          Your four-digit PIN
          <input
            ref={input}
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
    </Dialog>
  );
}
