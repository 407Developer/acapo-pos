'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api-client';
import { useOrganization } from '@/lib/use-organization';
import PinVerify from '@/components/PinVerify';
import { Button, PageSkeleton } from '@/components/Loading';
import { CheckCircle } from 'lucide-react';
type Approval = {
  id: string;
  type: string;
  amount: number;
  source_account: string;
  description: string;
  status: string;
  payee_name: string | null;
  account_name: string | null;
  bank_code: string | null;
  account_number: string | null;
  payment_status: string;
  created_at: string;
  approved_by: string | null;
};
export default function ApprovalsPage() {
  const organization = useOrganization();
  const [requests, setRequests] = useState<Approval[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [decision, setDecision] = useState<{
    id: string;
    approve: boolean;
    payout: boolean;
  } | null>(null);
  const fetchData = useCallback(async () => {
    const { data, error } = await supabase
      .from('approval_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) setMessage(error.message);
    if (data) setRequests(data);
    setLoading(false);
  }, []);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return fetchData();
    });
    return () => {
      active = false;
    };
  }, [fetchData]);
  async function decide(pin: string) {
    if (!decision) return;
    const res = await apiFetch('/api/approvals', {
      method: 'POST',
      body: JSON.stringify({ ...decision, pin }),
    });
    const result = await res.json();
    if (!res.ok) {
      void fetchData();
      throw new Error(result.error);
    }
    setDecision(null);
    setMessage(
      decision.approve
        ? 'Request approved. Payment status appears below.'
        : 'Request denied.',
    );
    void fetchData();
  }
  async function checkStatus(id: string) {
    setBusyId(id);
    try {
      const res = await apiFetch('/api/approvals', {
        method: 'POST',
        body: JSON.stringify({ id, check_status: true }),
      });
      const data = await res.json();
      setMessage(res.ok ? `Transfer status: ${data.status}` : data.error);
    } catch {
      setMessage('Could not check transfer status.');
    } finally {
      setBusyId(null);
      void fetchData();
    }
  }
  if (loading) return <PageSkeleton />;
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-2 flex items-center gap-2">
        <CheckCircle />
        Approval Queue
      </h1>
      <p className="text-slate-500 mb-6">
        {requests.filter((r) => r.status === 'pending').length} pending requests
      </p>
      {message && (
        <p role="status" className="p-4 bg-blue-50 rounded-lg mb-4">
          {message}
        </p>
      )}
      {decision && (
        <PinVerify
          title={
            decision.approve
              ? decision.payout
                ? 'Approve and pay via Paystack'
                : 'Confirm manual payment'
              : 'Deny request'
          }
          onConfirm={decide}
          onCancel={() => setDecision(null)}
        />
      )}
      {!requests.length && (
        <p className="p-6 bg-surface rounded-xl">No approval requests yet.</p>
      )}
      <div className="space-y-4">
        {requests.map((r) => (
          <article
            key={r.id}
            className="bg-surface rounded-xl border border-slate-200 p-5"
          >
            <div className="flex flex-wrap justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm text-slate-500 capitalize">
                  {r.type} · {r.source_account} ·{' '}
                  {new Date(r.created_at).toLocaleString()}
                </p>
                <p className="font-bold text-xl my-1">
                  ₦{Number(r.amount).toLocaleString()}
                </p>
                <p className="break-words">{r.description}</p>
                {r.account_name && (
                  <p className="text-sm text-slate-500 mt-2">
                    Payee: {r.account_name} · Bank {r.bank_code} · ••••
                    {r.account_number?.slice(-4)}
                  </p>
                )}
                <p className="text-sm mt-2 capitalize">
                  {r.status} · Payment: {r.payment_status}
                </p>
              </div>
              <div className="flex flex-wrap items-start gap-2">
                {r.status === 'pending' && (
                  <>
                    {organization?.online_payments && r.account_name && (
                      <Button
                        onClick={() =>
                          setDecision({ id: r.id, approve: true, payout: true })
                        }
                        className="px-4 py-3 rounded-lg bg-primary text-white"
                      >
                        Approve & pay
                      </Button>
                    )}
                    <Button
                      onClick={() =>
                        setDecision({ id: r.id, approve: true, payout: false })
                      }
                      className="px-4 py-3 rounded-lg bg-green-50 text-green-800"
                    >
                      Confirm manual payment
                    </Button>
                    <Button
                      onClick={() =>
                        setDecision({ id: r.id, approve: false, payout: false })
                      }
                      className="px-4 py-3 rounded-lg bg-red-50 text-red-700"
                    >
                      Deny
                    </Button>
                  </>
                )}
                {r.payment_status === 'processing' && (
                  <Button
                    busy={busyId === r.id}
                    onClick={() => checkStatus(r.id)}
                    className="px-4 py-3 border rounded-lg"
                  >
                    Check payout status
                  </Button>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
