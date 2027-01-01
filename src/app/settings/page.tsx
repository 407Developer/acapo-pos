'use client';

import { useState } from 'react';
import { Settings, UserPlus } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { Field, fieldClass } from '@/components/Field';
import { LoadError, StaleNotice } from '@/components/LoadError';
import { Button, PageSkeleton } from '@/components/Loading';
import { apiFetch } from '@/lib/api-client';
import { supabase } from '@/lib/supabase';
import { useLiveData } from '@/lib/use-live-data';
import { organizationChanged, useOrganization } from '@/lib/use-organization';
import { useRole } from '@/lib/use-role';

type Member = {
  id: string;
  full_name: string;
  role: string;
  active: boolean;
  created_at: string;
};
type Notify = (message: string, failed?: boolean) => void;

const roles = { cashier: 'Cashier', manager: 'Manager', admin: 'Admin' };
const roleOptions = Object.entries(roles).map(([value, label]) => (
  <option key={value} value={value}>
    {label}
  </option>
));
const primaryButton =
  'min-h-11 bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-hover disabled:opacity-50';

async function loadTeam() {
  const { data } = await supabase
    .from('user_profiles')
    .select('id,full_name,role,active,created_at')
    .order('created_at')
    .throwOnError();
  return data as Member[];
}

export default function SettingsPage() {
  const { data: team, error, refresh } = useLiveData(loadTeam);
  const organization = useOrganization();
  const { role } = useRole();
  const isAdmin = role === 'admin';
  const [message, setMessage] = useState({ text: '', failed: false });
  const notify: Notify = (text, failed = false) => setMessage({ text, failed });

  if (!team) return error ? <LoadError message={error} /> : <PageSkeleton />;
  return (
    <div className="p-4 sm:p-6 max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
        <Settings className="w-6 h-6" />
        Settings
      </h1>
      {error && <StaleNotice />}
      {message.text && (
        <p
          role={message.failed ? 'alert' : 'status'}
          className={twMerge(
            'sticky top-16 lg:top-4 z-10 p-3 rounded-lg text-sm',
            message.failed
              ? 'bg-red-100 text-red-800'
              : 'bg-green-100 text-green-800',
          )}
        >
          {message.text}
        </p>
      )}
      {isAdmin && organization && (
        <OrganizationForm organization={organization} notify={notify} />
      )}
      <section className="bg-surface rounded-xl shadow-md">
        <h2 className="px-5 py-4 border-b border-gray-200 text-lg font-semibold text-gray-900">
          Team members
        </h2>
        <ul className="divide-y divide-gray-100">
          {team.map((member) => (
            <TeamMember
              key={member.id}
              member={member}
              editable={isAdmin}
              notify={notify}
              refresh={refresh}
            />
          ))}
        </ul>
      </section>
      {isAdmin && <AddMember notify={notify} refresh={refresh} />}
    </div>
  );
}

function OrganizationForm({
  organization,
  notify,
}: {
  organization: { id: string; name: string; receipt_footer: string };
  notify: Notify;
}) {
  const [name, setName] = useState(organization.name);
  const [footer, setFooter] = useState(organization.receipt_footer);
  const [busy, setBusy] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const { error } = await supabase
      .from('organizations')
      .update({ name: name.trim(), receipt_footer: footer.trim() })
      .eq('id', organization.id)
      .select('id')
      .single();
    setBusy(false);
    if (error) return notify(error.message, true);
    notify('Organization details saved');
    organizationChanged();
  }

  return (
    <form
      onSubmit={save}
      className="bg-surface rounded-xl shadow-md p-5 space-y-4"
    >
      <h2 className="text-lg font-semibold text-gray-900">Organization</h2>
      <Field
        label="Organization name"
        required
        maxLength={80}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Field
        label="Message at the bottom of receipts"
        maxLength={200}
        value={footer}
        onChange={(e) => setFooter(e.target.value)}
      />
      <Button
        busy={busy}
        type="submit"
        disabled={busy || !name.trim()}
        className={primaryButton}
      >
        Save details
      </Button>
    </form>
  );
}

function TeamMember({
  member,
  editable,
  notify,
  refresh,
}: {
  member: Member;
  editable: boolean;
  notify: Notify;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  async function update(change: { p_role: string } | { p_active: boolean }) {
    setBusy(true);
    const { error } = await supabase.rpc('update_team_member', {
      p_user_id: member.id,
      ...change,
    });
    if (error) notify(error.message, true);
    else {
      notify(`${member.full_name} updated`);
      await refresh();
      organizationChanged();
    }
    setBusy(false);
  }

  return (
    <li className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="font-medium text-gray-900 break-words">
          {member.full_name}
        </p>
        <p className="text-sm text-gray-500">
          {member.active
            ? `Joined ${new Date(member.created_at).toLocaleDateString()}`
            : 'Access is off'}
        </p>
      </div>
      {editable ? (
        <div className="flex items-center gap-2">
          <select
            aria-label={`Role of ${member.full_name}`}
            value={member.role}
            disabled={busy}
            onChange={(e) => update({ p_role: e.target.value })}
            className={twMerge(fieldClass, 'mt-0 w-auto')}
          >
            {roleOptions}
          </select>
          <Button
            busy={busy}
            disabled={busy}
            aria-label={`Turn ${member.active ? 'off' : 'on'} access for ${member.full_name}`}
            onClick={() => {
              if (
                !member.active ||
                confirm(
                  `Turn off access for ${member.full_name}? They will not be able to use the app until you turn it on again.`,
                )
              )
                update({ p_active: !member.active });
            }}
            className={twMerge(
              'min-h-11 border rounded-lg px-3 text-sm font-medium',
              member.active
                ? 'border-red-200 text-red-700'
                : 'border-gray-300 text-gray-700',
            )}
          >
            {member.active ? 'Turn off' : 'Turn on'}
          </Button>
        </div>
      ) : (
        <span className="px-2 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-800">
          {roles[member.role as keyof typeof roles]}
        </span>
      )}
    </li>
  );
}

const nobody = {
  full_name: '',
  email: '',
  password: '',
  role: 'cashier',
  pin: '',
};

function AddMember({
  notify,
  refresh,
}: {
  notify: Notify;
  refresh: () => Promise<void>;
}) {
  const [member, setMember] = useState(nobody);
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<typeof nobody>) =>
    setMember({ ...member, ...change });

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await apiFetch('/api/team', {
        method: 'POST',
        body: JSON.stringify(member),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      notify(`${member.full_name} can now sign in with ${member.email}`);
      setMember(nobody);
      await refresh();
    } catch (cause) {
      notify(
        cause instanceof Error ? cause.message : 'Could not create user',
        true,
      );
    }
    setBusy(false);
  }

  return (
    <form
      onSubmit={create}
      className="bg-surface rounded-xl shadow-md p-5 space-y-4"
    >
      <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
        <UserPlus className="w-5 h-5" />
        Add a team member
      </h2>
      <Field
        label="Full name"
        required
        autoComplete="off"
        value={member.full_name}
        onChange={(e) => set({ full_name: e.target.value })}
      />
      <Field
        label="Email for sign-in"
        type="email"
        required
        autoComplete="off"
        value={member.email}
        onChange={(e) => set({ email: e.target.value })}
      />
      <Field
        label="Password (at least 8 characters)"
        type="password"
        required
        minLength={8}
        autoComplete="new-password"
        value={member.password}
        onChange={(e) => set({ password: e.target.value })}
      />
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-medium text-gray-700">
          Role
          <select
            value={member.role}
            onChange={(e) => set({ role: e.target.value })}
            className={fieldClass}
          >
            {roleOptions}
          </select>
        </label>
        <Field
          label="4-digit PIN"
          type="password"
          inputMode="numeric"
          required
          pattern="[0-9]{4}"
          maxLength={4}
          autoComplete="off"
          value={member.pin}
          onChange={(e) => set({ pin: e.target.value.replace(/\D/g, '') })}
        />
      </div>
      <Button
        busy={busy}
        type="submit"
        disabled={busy}
        className={primaryButton}
      >
        Add team member
      </Button>
    </form>
  );
}
