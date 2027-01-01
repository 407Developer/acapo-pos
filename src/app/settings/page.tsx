'use client';
import { Button, PageSkeleton } from '@/components/Loading';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api-client';
import { Settings, UserPlus, ShieldCheck } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

type UserProfile = {
  id: string;
  full_name: string;
  role: string;
  created_at: string;
};

export default function SettingsPage() {
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('cashier');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fetchUsers = useCallback(async () => {
    try {
      const { data } = await supabase
        .from('user_profiles')
        .select('id,full_name,role,created_at')
        .throwOnError()
        .order('created_at');
      if (data) setUsers(data);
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
      await fetchUsers();
    }
    run();
  }, [fetchUsers]);

  async function handleCreateUser() {
    if (!fullName || !email || !password) {
      setMessage({
        type: 'error',
        text: 'Name, email, and password are required',
      });
      return;
    }
    if (pin.length !== 4 || !/^\d{4}$/.test(pin)) {
      setMessage({ type: 'error', text: 'PIN must be exactly 4 digits' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const res = await apiFetch('/api/team', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          full_name: fullName,
          role,
          pin,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      setMessage({
        type: 'success',
        text: `User ${email} created successfully`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Could not create user',
      });
      setLoading(false);
      return;
    }

    setFullName('');
    setEmail('');
    setPassword('');
    setPin('');
    setRole('cashier');
    setLoading(false);
    fetchUsers();
  }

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
      <h1 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
        <Settings className="w-6 h-6" />
        Settings
      </h1>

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

      {/* Add User */}
      <div className="bg-surface rounded-xl shadow-md p-6 mb-6 max-w-2xl">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <UserPlus className="w-5 h-5" />
          Add Team Member
        </h2>
        <div className="space-y-3">
          <input
            type="text"
            placeholder="Full Name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="email"
            placeholder="Email (for login)"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="password"
            placeholder="Password (min. 8 characters)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <div className="grid grid-cols-2 gap-3">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="cashier">Cashier</option>
              <option value="manager">Manager</option>
              <option value="admin">Admin</option>
            </select>
            <div className="relative">
              <ShieldCheck className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="4-digit PIN"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                className="w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 tracking-widest"
              />
            </div>
          </div>
          <Button
            busy={loading}
            onClick={handleCreateUser}
            disabled={loading}
            className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-hover disabled:opacity-50"
          >
            {loading ? 'Creating...' : 'Create User'}
          </Button>
        </div>
      </div>

      {/* User List */}
      <div className="bg-surface rounded-xl shadow-md overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Team Members</h2>
        </div>
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50">
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Name
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Role
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Joined
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr
                key={user.id}
                className="border-b border-gray-100 hover:bg-gray-50"
              >
                <td className="py-3 px-4 font-medium">{user.full_name}</td>
                <td className="py-3 px-4">
                  <span
                    className={twMerge(
                      'px-2 py-1 rounded-full text-xs font-medium',
                      user.role === 'admin'
                        ? 'bg-purple-100 text-purple-800'
                        : user.role === 'manager'
                          ? 'bg-blue-100 text-blue-800'
                          : 'bg-gray-100 text-gray-800',
                    )}
                  >
                    {user.role}
                  </span>
                </td>
                <td className="py-3 px-4 text-gray-500 text-sm">
                  {new Date(user.created_at).toLocaleDateString()}
                </td>
              </tr>
            ))}
            {users.length === 0 && (
              <tr>
                <td colSpan={3} className="py-8 text-center text-gray-500">
                  No team members yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
