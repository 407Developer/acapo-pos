'use client';
import { useState } from 'react';
import Link from 'next/link';
import { siteUrl } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/Loading';
export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo: `${siteUrl()}/reset-password` },
      );
      if (error) throw new Error(error.message);
      setMessage(
        'If an account exists for this email, a password reset link is on its way. Check your inbox.',
      );
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : 'Reset email could not be sent',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-md bg-surface rounded-2xl p-6 space-y-5 shadow-sm"
      >
        <h1 className="text-2xl font-bold">Reset your password</h1>
        <p className="text-slate-500">
          Enter your email to receive a reset link.
        </p>
        {message && (
          <p role="status" className="bg-blue-50 rounded-lg p-3">
            {message}
          </p>
        )}
        <label className="block">
          Email
          <input
            required
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="block w-full border rounded-lg p-3 mt-1"
          />
        </label>
        <Button
          busy={busy}
          className="w-full bg-primary text-white rounded-lg p-3"
        >
          Send reset link
        </Button>
        <Link href="/login" className="block text-center text-blue-700 py-3">
          Back to sign in
        </Link>
      </form>
    </div>
  );
}
