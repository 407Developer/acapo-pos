// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { table } from './helpers/table';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock('@/lib/api-client', () => ({ apiFetch: vi.fn() }));
import SettingsPage from '@/app/settings/page';

let role: string;
let refusal: { message: string } | null;
const member = (id: string, full_name: string, role: string) => ({
  id,
  full_name,
  role,
  active: true,
  created_at: '2027-01-01T08:00:00Z',
});

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  role = 'admin';
  refusal = null;
  vi.stubGlobal('confirm', () => true);
  const rows: Record<string, Record<string, unknown>[]> = {
    organizations: [{ id: 'org1', name: 'Ada Stores', receipt_footer: '' }],
    user_profiles: [
      member('u1', 'Ada', 'admin'),
      member('u2', 'Bola', 'cashier'),
    ],
  };
  mocks.from.mockImplementation((name: string) => table(rows[name]));
  mocks.rpc.mockImplementation(
    async (name: string, change: Record<string, unknown>) => {
      if (name === 'app_role') return { data: role, error: null };
      if (!refusal)
        rows.user_profiles = rows.user_profiles.map((row) =>
          row.id === change.p_user_id
            ? {
                ...row,
                ...(change.p_role ? { role: change.p_role } : {}),
                ...('p_active' in change ? { active: change.p_active } : {}),
              }
            : row,
        );
      return { data: null, error: refusal };
    },
  );
});

it('lets an admin change a role and turn access off and on', async () => {
  render(<SettingsPage />);
  fireEvent.change(await screen.findByLabelText('Role of Bola'), {
    target: { value: 'manager' },
  });
  await waitFor(() =>
    expect(screen.getByLabelText('Role of Bola')).toHaveValue('manager'),
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Turn off access for Bola' }),
  );
  expect(await screen.findByText('Access is off')).toBeInTheDocument();
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Turn on access for Bola' }),
    ).toBeEnabled(),
  );
});

it('sends only the change the admin made', async () => {
  render(<SettingsPage />);
  fireEvent.change(await screen.findByLabelText('Role of Bola'), {
    target: { value: 'manager' },
  });
  expect(mocks.rpc).toHaveBeenLastCalledWith('update_team_member', {
    p_user_id: 'u2',
    p_role: 'manager',
  });
  const turnOff = await screen.findByRole('button', {
    name: 'Turn off access for Bola',
  });
  await waitFor(() => expect(turnOff).toBeEnabled());
  fireEvent.click(turnOff);
  expect(mocks.rpc).toHaveBeenLastCalledWith('update_team_member', {
    p_user_id: 'u2',
    p_active: false,
  });
  expect(await screen.findByText('Access is off')).toBeInTheDocument();
});

it('keeps the old role on screen when the change is refused', async () => {
  refusal = { message: 'Keep at least one active admin' };
  render(<SettingsPage />);
  fireEvent.change(await screen.findByLabelText('Role of Ada'), {
    target: { value: 'cashier' },
  });
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Keep at least one active admin',
  );
  expect(screen.getByLabelText('Role of Ada')).toHaveValue('admin');
});

it('shows other staff the team without any controls', async () => {
  role = 'manager';
  render(<SettingsPage />);
  expect(await screen.findByText('Bola')).toBeInTheDocument();
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('app_role'));
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

it('hides the controls as soon as an admin gives up that role', async () => {
  render(<SettingsPage />);
  const ownRole = await screen.findByLabelText('Role of Ada');
  role = 'cashier';
  fireEvent.change(ownRole, { target: { value: 'cashier' } });
  await waitFor(() =>
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument(),
  );
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});
