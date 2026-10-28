'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { CheckCircle, Clock } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import PinVerify from '@/components/PinVerify';

type ApprovalRequest = {
  id: string;
  requested_by: string;
  type: string;
  amount: number;
  source_account: string;
  description: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
  user_profiles?: { full_name: string };
};

export default function ApprovalsPage() {
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [verifyTarget, setVerifyTarget] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const fetchData = useCallback(async () => {
    const { data } = await supabase
      .from('approval_requests')
      .select('*, user_profiles(full_name)')
      .order('created_at', { ascending: false });

    if (data) {
      setRequests(data);
      setPendingCount(data.filter((r) => r.status === 'pending').length);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      if (!cancelled) await fetchData();
    }
    run();
    const interval = setInterval(run, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [fetchData]);

  async function handleApprove(id: string) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { error } = await supabase
      .from('approval_requests')
      .update({
        status: 'approved',
        approved_by: user.id,
        resolved_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({ type: 'success', text: 'Request approved' });
      fetchData();
    }
  }

  async function handleDeny(id: string) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { error } = await supabase
      .from('approval_requests')
      .update({
        status: 'denied',
        approved_by: user.id,
        resolved_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({ type: 'success', text: 'Request denied' });
      fetchData();
    }
  }

  function handlePinSuccess() {
    if (verifyTarget) {
      handleApprove(verifyTarget);
      setVerifyTarget(null);
    }
  }

  const pending = requests.filter((r) => r.status === 'pending');
  const resolved = requests.filter((r) => r.status !== 'pending');

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-2 flex items-center gap-2">
        <CheckCircle className="w-6 h-6" />
        Approval Queue
      </h1>
      <p className="text-gray-500 mb-6">{pendingCount} pending request{pendingCount !== 1 ? 's' : ''}</p>

      {message && (
        <div
          className={twMerge(
            'mb-4 p-3 rounded-lg text-sm',
            message.type === 'success' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
          )}
        >
          {message.text}
        </div>
      )}

      {verifyTarget && (
        <PinVerify
          onSuccess={handlePinSuccess}
          onCancel={() => setVerifyTarget(null)}
        />
      )}

      {/* Pending */}
      <div className="mb-8">
        <h2 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
          <Clock className="w-5 h-5 text-yellow-500" />
          Pending
        </h2>
        {pending.length === 0 ? (
          <p className="text-gray-500 bg-white rounded-xl p-6 text-center">No pending requests</p>
        ) : (
          <div className="space-y-3">
            {pending.map((req) => (
              <div key={req.id} className="bg-white border border-yellow-200 rounded-xl p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="px-2 py-0.5 bg-yellow-100 text-yellow-800 rounded text-xs font-medium uppercase">
                        {req.type}
                      </span>
                      <span className="text-xs text-gray-500">{req.source_account}</span>
                    </div>
                    <p className="font-semibold text-gray-900 text-lg">₦{req.amount.toLocaleString()}</p>
                    <p className="text-sm text-gray-600">{req.description}</p>
                    <p className="text-xs text-gray-400 mt-1">
                      Requested by {req.user_profiles?.full_name || 'Unknown'} ·{' '}
                      {new Date(req.created_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setVerifyTarget(req.id)}
                      className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-medium hover:bg-green-700"
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => handleDeny(req.id)}
                      className="px-4 py-2 bg-red-100 text-red-700 rounded-lg text-sm font-medium hover:bg-red-200"
                    >
                      Deny
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Resolved */}
      <div>
        <h2 className="text-lg font-semibold text-gray-900 mb-3">History</h2>
        {resolved.length === 0 ? (
          <p className="text-gray-500 bg-white rounded-xl p-6 text-center">No resolved requests</p>
        ) : (
          <div className="bg-white rounded-xl shadow-md overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50">
                  <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">Type</th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">Description</th>
                  <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">Amount</th>
                  <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">Status</th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">Date</th>
                </tr>
              </thead>
              <tbody>
                {resolved.map((req) => (
                  <tr key={req.id} className="border-b border-gray-100">
                    <td className="py-3 px-4 text-sm uppercase font-medium">{req.type}</td>
                    <td className="py-3 px-4 text-gray-600 text-sm">{req.description}</td>
                    <td className="py-3 px-4 text-right text-sm">₦{req.amount.toLocaleString()}</td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={twMerge(
                          'px-2 py-1 rounded-full text-xs font-medium',
                          req.status === 'approved'
                            ? 'bg-green-100 text-green-800'
                            : 'bg-red-100 text-red-800'
                        )}
                      >
                        {req.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-gray-500 text-sm">
                      {req.resolved_at ? new Date(req.resolved_at).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
