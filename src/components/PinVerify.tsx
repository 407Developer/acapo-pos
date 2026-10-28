'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Lock } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

type PinVerifyProps = {
  onSuccess: () => void;
  onCancel: () => void;
};

export default function PinVerify({ onSuccess, onCancel }: PinVerifyProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleVerify() {
    if (pin.length !== 4) {
      setError('PIN must be 4 digits');
      return;
    }

    setLoading(true);
    setError('');

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setError('Not authenticated');
      setLoading(false);
      return;
    }

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('pin_hash')
      .eq('id', user.id)
      .single();

    if (!profile) {
      setError('User profile not found');
      setLoading(false);
      return;
    }

    const res = await fetch('/api/verify-pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin, hash: profile.pin_hash }),
    });

    const { valid } = await res.json();

    if (valid) {
      onSuccess();
    } else {
      setError('Incorrect PIN');
      setPin('');
    }
    setLoading(false);
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2 bg-blue-100 rounded-lg">
            <Lock className="w-5 h-5 text-blue-600" />
          </div>
          <h3 className="text-lg font-semibold text-gray-900">Enter PIN to Approve</h3>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-100 text-red-800 rounded-lg text-sm">
            {error}
          </div>
        )}

        <input
          type="password"
          inputMode="numeric"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          placeholder="····"
          className="w-full text-center text-2xl tracking-[0.5em] py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 mb-4"
          autoFocus
          onKeyDown={(e) => e.key === 'Enter' && handleVerify()}
        />

        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 py-2.5 border border-gray-300 rounded-lg font-medium text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={handleVerify}
            disabled={loading || pin.length !== 4}
            className={twMerge(
              'flex-1 py-2.5 bg-blue-600 text-white rounded-lg font-medium',
              loading || pin.length !== 4 ? 'opacity-50 cursor-not-allowed' : 'hover:bg-blue-700'
            )}
          >
            {loading ? 'Verifying...' : 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}
