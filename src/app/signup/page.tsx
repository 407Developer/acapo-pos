'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api-client';
import { Button } from '@/components/Loading';
export default function SignupPage() {
  const router = useRouter();
  const [hasSession, setHasSession] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    void supabase.auth
      .getSession()
      .then(({ data }) => setHasSession(!!data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, session) =>
      setHasSession(!!session),
    );
    return () => data.subscription.unsubscribe();
  }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      let {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/signup` },
        });
        if (error) throw new Error(error.message);
        session = data.session;
        if (!session) {
          setMessage(
            'Check your email to confirm your account, then return here to finish your name and PIN.',
          );
          return;
        }
      }
      const res = await apiFetch('/api/setup-pin', {
        method: 'POST',
        body: JSON.stringify({
          user_id: session.user.id,
          full_name: name,
          pin,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      router.replace('/');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Setup failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-surface rounded-2xl p-6 max-w-md w-full space-y-4"
      >
        <h1 className="text-2xl font-bold">Initial admin setup</h1>
        <p className="text-sm text-slate-500">
          Use the email configured for initial setup. Existing teams add members
          in Settings.
        </p>
        {message && (
          <p role="status" className="bg-blue-50 p-3 rounded-lg">
            {message}
          </p>
        )}
        <label className="block">
          Full name
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="block border rounded-lg p-3 w-full"
          />
        </label>
        {!hasSession && (
          <>
            <label className="block">
              Email
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="block border rounded-lg p-3 w-full"
              />
            </label>
            <label className="block">
              Password
              <input
                required
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="block border rounded-lg p-3 w-full"
              />
            </label>
          </>
        )}
        <label className="block">
          Approval PIN
          <input
            required
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            className="block border rounded-lg p-3 w-full"
          />
        </label>
        <Button
          busy={busy}
          className="bg-primary text-white rounded-lg p-3 w-full"
        >
          Complete setup
        </Button>
        <Link href="/login" className="block text-blue-700 text-center py-3">
          Back to sign in
        </Link>
      </form>
    </div>
  );
}
