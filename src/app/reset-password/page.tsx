'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { Button, PageSkeleton } from '@/components/Loading';
export default function ResetPasswordPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (active) {
          setReady(!!data.session);
          if (!data.session)
            setMessage(
              'This reset link has expired or is invalid. Request a new link.',
            );
        }
      } catch {
        if (active)
          setMessage(
            'This reset link could not be verified. Request a new link.',
          );
      } finally {
        if (active) setChecking(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8 || password !== confirm) {
      setMessage(
        'Use at least 8 characters and enter the same password twice.',
      );
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw new Error(error.message);
      await supabase.auth.signOut({ scope: 'local' });
      router.replace('/login?password=updated');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Password update failed');
    } finally {
      setBusy(false);
    }
  }
  if (checking) return <PageSkeleton />;
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-md bg-surface rounded-2xl p-6 space-y-5 shadow-sm"
      >
        <h1 className="text-2xl font-bold">Choose a new password</h1>
        {message && (
          <p role="status" className="p-3 rounded-lg bg-blue-50">
            {message}
          </p>
        )}
        {ready && (
          <>
            <label className="block">
              New password
              <input
                required
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="block w-full border rounded-lg p-3 mt-1"
              />
            </label>
            <label className="block">
              Confirm password
              <input
                required
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="block w-full border rounded-lg p-3 mt-1"
              />
            </label>
            <Button
              busy={busy}
              className="w-full bg-primary text-white rounded-lg p-3"
            >
              Update password
            </Button>
          </>
        )}
        <Link
          href="/forgot-password"
          className="block text-center text-blue-700 py-3"
        >
          Request another reset link
        </Link>
      </form>
    </div>
  );
}
