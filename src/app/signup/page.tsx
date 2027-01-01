'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/Field';
import { Button } from '@/components/Loading';
import { apiUrl } from '@/lib/app';
import { supabase } from '@/lib/supabase';

export default function SignupPage() {
  const router = useRouter();
  const [organization, setOrganization] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(apiUrl('/api/register'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organization,
          full_name: fullName,
          email,
          password,
          pin,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      router.replace(signInError ? '/login' : '/');
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'Could not register your organization',
      );
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-gray-50 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-surface rounded-2xl shadow-lg p-6 sm:p-8 max-w-md w-full space-y-4"
      >
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            Register your organization
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            You become its admin. Joining a team that already uses Acapo POS?
            Ask its admin to add you instead.
          </p>
        </div>
        {error && (
          <p role="alert" className="bg-red-100 text-red-800 p-3 rounded-lg">
            {error}
          </p>
        )}
        <Field
          label="Organization name"
          required
          maxLength={80}
          autoComplete="organization"
          value={organization}
          onChange={(e) => setOrganization(e.target.value)}
        />
        <Field
          label="Your full name"
          required
          maxLength={120}
          autoComplete="name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
        />
        <Field
          label="Email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field
          label="Password (at least 8 characters)"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Field
          label="4-digit PIN for approving payments"
          type="password"
          inputMode="numeric"
          required
          pattern="[0-9]{4}"
          maxLength={4}
          autoComplete="off"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        />
        <Button
          busy={busy}
          type="submit"
          disabled={busy}
          className="bg-primary text-white rounded-lg p-3 w-full font-medium hover:bg-primary-hover disabled:opacity-50"
        >
          {busy ? 'Registering...' : 'Register'}
        </Button>
        <Link href="/login" className="block text-blue-700 text-center py-3">
          Back to sign in
        </Link>
      </form>
    </div>
  );
}
