// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { table } from './helpers/table';

const mocks = vi.hoisted(() => ({ onlinePayments: false }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (name: string) =>
      table(
        name === 'organizations'
          ? [
              {
                id: 'org1',
                name: 'Ada Stores',
                online_payments: mocks.onlinePayments,
              },
            ]
          : [],
      ),
  },
}));
vi.mock('@/lib/api-client', () => ({ apiFetch: vi.fn() }));
import ExpensesPage from '@/app/expenses/page';

afterEach(cleanup);

it.each([true, false])(
  'offers Paystack only with online payments on: %s',
  async (on) => {
    mocks.onlinePayments = on;
    render(<ExpensesPage />);
    await screen.findByRole('button', { name: 'Record Expense' });
    const offer = screen.queryByLabelText('Pay via Paystack after approval');
    if (on) expect(offer).toBeInTheDocument();
    else expect(offer).not.toBeInTheDocument();
  },
);
