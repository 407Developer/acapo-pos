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

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args: unknown) => ({
      throwOnError: () => mocks.rpc(name, args),
    }),
    from: () => ({
      select: () => ({
        order: async () => ({ data: [{ id: 'u1', full_name: 'Chidi' }] }),
      }),
    }),
  },
}));
import AuditPage from '@/app/audit/page';

const event = {
  at: '2026-12-29T10:00:00Z',
  actor_id: 'u1',
  actor_name: 'Chidi',
  kind: 'stock',
  entries: [
    {
      id: 'e1',
      table: 'products',
      action: 'INSERT',
      old: null,
      new: { name: 'Rice', sell_price: 100 },
    },
  ],
};

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: { total: 26, events: [event] } });
});

it('lists events in plain words and stops at the last page', async () => {
  render(<AuditPage />);
  expect(await screen.findAllByText('Added product Rice')).not.toHaveLength(0);
  expect(screen.getByText('Page 1 of 2 · 26 events')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText(/Page 2 of 2/)).toBeInTheDocument();
  await waitFor(() =>
    expect(mocks.rpc).toHaveBeenLastCalledWith(
      'get_audit_events',
      expect.objectContaining({ p_offset: 25 }),
    ),
  );
  expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
});

it('sends the chosen days as Lagos days and goes back to page one', async () => {
  render(<AuditPage />);
  await screen.findByText('Page 1 of 2 · 26 events');
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText(/Page 2 of 2/);
  fireEvent.change(screen.getByLabelText('From'), {
    target: { value: '2026-12-01' },
  });
  fireEvent.change(screen.getByLabelText('To'), {
    target: { value: '2026-12-31' },
  });
  fireEvent.change(screen.getByLabelText('Staff'), { target: { value: 'u1' } });
  fireEvent.change(screen.getByLabelText('Activity'), {
    target: { value: 'sale' },
  });
  await waitFor(() =>
    expect(mocks.rpc).toHaveBeenLastCalledWith('get_audit_events', {
      p_from: '2026-11-30T23:00:00.000Z',
      p_to: '2026-12-31T23:00:00.000Z',
      p_actor: 'u1',
      p_kind: 'sale',
      p_limit: 25,
      p_offset: 0,
    }),
  );
});

it('asks for both dates instead of showing or exporting old results', async () => {
  render(<AuditPage />);
  await screen.findByText('Page 1 of 2 · 26 events');
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '' } });
  expect(
    screen.getByText('Choose both dates to see the audit trail.'),
  ).toBeInTheDocument();
  expect(screen.queryByText('Added product Rice')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
});

it('tells a cashier that the page is for managers', async () => {
  mocks.rpc.mockRejectedValue({ message: 'Not authorized' });
  render(<AuditPage />);
  expect(
    await screen.findByText(
      'Only managers and admins can see the audit trail.',
    ),
  ).toBeInTheDocument();
});
