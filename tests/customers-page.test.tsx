// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc },
}));
import CustomersPage from '@/app/customers/page';

const customers = [
  {
    id: 'c1',
    name: 'Ada',
    phone: '08031234567',
    email: null,
    credit_limit: 500,
    notes: 'Pays on Fridays',
    owed: 150,
    overdue: 100,
  },
  {
    id: 'c2',
    name: 'Bola',
    phone: null,
    email: null,
    credit_limit: null,
    notes: null,
    owed: 0,
    overdue: 0,
  },
];
let saved: object;
let role: string;
let filters: [string, ...unknown[]][];

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  role = 'manager';
  filters = [];
  saved = customers[0];
  mocks.from.mockReturnValue({
    select: () => ({
      eq: () => ({ single: async () => ({ data: saved, error: null }) }),
    }),
  });
  mocks.rpc.mockImplementation((name: string) => {
    if (name === 'app_role')
      return Promise.resolve({ data: role, error: null });
    if (name === 'save_customer')
      return Promise.resolve({ data: 'c3', error: null });
    const query: unknown = new Proxy(
      {},
      {
        get: (_, method: string) =>
          method === 'then'
            ? (resolve: (value: unknown) => void) =>
                resolve({ data: customers, count: 2, error: null })
            : (...args: unknown[]) => {
                filters.push([method, ...args]);
                return query;
              },
      },
    );
    return query;
  });
});

it('shows what each customer owes and links to their credit sales', async () => {
  render(<CustomersPage />);
  const ada = (await screen.findByText('Ada')).closest('li')!;
  expect(within(ada).getByText('Owes ₦150.00')).toBeInTheDocument();
  expect(within(ada).getByText(/₦100.00 overdue/)).toBeInTheDocument();
  expect(within(ada).getByText(/limit ₦500.00/)).toBeInTheDocument();
  expect(
    within(ada).getByRole('link', { name: 'Credit sales' }),
  ).toHaveAttribute('href', '/credit?customer=c1');
  fireEvent.click(screen.getByLabelText('Only customers who owe money'));
  await waitFor(() => expect(filters).toContainEqual(['gt', 'owed', 0]));
});

it('finds a phone number however it is typed', async () => {
  render(<CustomersPage />);
  fireEvent.change(await screen.findByRole('searchbox'), {
    target: { value: '0803 123-4567' },
  });
  await waitFor(() =>
    expect(filters).toContainEqual([
      'or',
      expect.stringContaining('phone.ilike."%08031234567%"'),
    ]),
  );
});

it('adds a customer with a phone and a credit limit', async () => {
  render(<CustomersPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add customer' }));
  const dialog = await screen.findByRole('dialog');
  const type = (label: RegExp, value: string) =>
    fireEvent.change(within(dialog).getByLabelText(label), {
      target: { value },
    });
  type(/^Customer name/, 'Chidi');
  type(/^Phone/, '0803 000 0000');
  await within(dialog).findByLabelText(/^Credit limit \(leave/);
  type(/^Credit limit/, '2000');
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Save customer' }),
  );
  expect(await screen.findByText('Customer saved')).toBeInTheDocument();
  expect(mocks.rpc).toHaveBeenCalledWith('save_customer', {
    p_id: null,
    p_name: 'Chidi',
    p_phone: '0803 000 0000',
    p_email: null,
    p_credit_limit: 2000,
    p_notes: null,
  });
});

it('lets a cashier see but not change the credit limit', async () => {
  role = 'cashier';
  render(<CustomersPage />);
  const ada = (await screen.findByText('Ada')).closest('li')!;
  fireEvent.click(within(ada).getByRole('button', { name: 'Edit' }));
  const limit = await screen.findByLabelText(/Credit limit \(a manager/);
  expect(limit).toBeDisabled();
  expect(limit).toHaveValue(500);
});

it('edits the customer as saved now, not as the page first showed them', async () => {
  render(<CustomersPage />);
  const ada = (await screen.findByText('Ada')).closest('li')!;
  saved = { ...customers[0], notes: 'Moved shop' };
  fireEvent.click(within(ada).getByRole('button', { name: 'Edit' }));
  expect(await screen.findByLabelText('Notes')).toHaveValue('Moved shop');
});

it('opens one customer at a time so details cannot mix', async () => {
  const replies: Record<string, (value: unknown) => void> = {};
  mocks.from.mockReturnValue({
    select: () => ({
      eq: (_: string, id: string) => ({
        single: () => new Promise((resolve) => (replies[id] = resolve)),
      }),
    }),
  });
  render(<CustomersPage />);
  await screen.findByText('Ada');
  const [editAda, editBola] = screen.getAllByRole('button', { name: 'Edit' });
  fireEvent.click(editAda);
  fireEvent.click(editBola);
  fireEvent.click(screen.getByRole('button', { name: 'Add customer' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(Object.keys(replies)).toEqual(['c1']);
  replies.c1({ data: customers[0], error: null });
  expect(await screen.findByLabelText(/^Customer name/)).toHaveValue('Ada');
  expect(editBola).toBeEnabled();
});
