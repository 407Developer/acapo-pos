// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { table } from './helpers/table';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc },
}));
import DashboardPage from '@/app/page';

const account = (id: string, balance = 0) => ({ id, name: id, balance });
let accounts: ReturnType<typeof account>[];
const cards = () =>
  screen.getAllByText(/^ACC_/).map((heading) => heading.textContent);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  vi.useFakeTimers();
  accounts = ['ACC_1', 'ACC_2A', 'ACC_2B', 'ACC_3'].map((id) => account(id));
  mocks.from.mockImplementation((name: string) =>
    table(name === 'accounts' ? accounts : []),
  );
  mocks.rpc.mockReturnValue({ throwOnError: async () => ({ data: null }) });
});

it('keeps the account cards in place after a payment changes one of them', async () => {
  render(<DashboardPage />);
  await act(() => vi.advanceTimersByTimeAsync(100));
  const before = cards();
  accounts = [
    account('ACC_2A'),
    account('ACC_2B'),
    account('ACC_3'),
    account('ACC_1', 5000),
  ];
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(screen.getByText(/5,000/)).toBeInTheDocument();
  expect(cards()).toEqual(before);
});

it('keeps the last figures on screen when a refresh fails', async () => {
  accounts[0].balance = 5000;
  render(<DashboardPage />);
  await act(() => vi.advanceTimersByTimeAsync(100));
  mocks.from.mockImplementation(() => {
    throw new Error('Network down');
  });
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(screen.getByText(/5,000/)).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Could not refresh. These are the last figures loaded.',
  );
});
