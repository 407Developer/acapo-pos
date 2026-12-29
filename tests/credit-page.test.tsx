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

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  apiFetch: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock('@/lib/api-client', () => ({ apiFetch: mocks.apiFetch }));
import CreditPage from '@/app/credit/page';

const sale = {
  id: 'late',
  customer_name: 'Ada',
  customer_email: null,
  product_name: 'Rice',
  quantity: 2,
  total_amount: 200,
  amount_paid: 50,
  status: 'outstanding',
  due_date: '2020-01-01',
  notes: 'Call first',
  write_off_reason: null,
  created_at: '2019-12-01T10:00:00Z',
};
const closed = {
  ...sale,
  id: 'closed',
  customer_name: 'Bola',
  status: 'written_off',
  write_off_reason: 'Moved away',
};
let tables: Record<string, unknown[]>;
let filters: [string, ...unknown[]][];
let role: string;

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  role = 'manager';
  filters = [];
  tables = {
    credit_sales: [sale, closed],
    credit_payments: [
      {
        id: 'p1',
        amount: 30,
        reference: 'manual_1',
        created_by: 'u1',
        created_at: '2020-01-02T10:00:00Z',
      },
      {
        id: 'p3',
        amount: 10,
        reference: 'credit_typed_by_staff',
        created_by: 'u2',
        created_at: '2020-01-03T09:00:00Z',
      },
      {
        id: 'p2',
        amount: 20,
        reference: 'credit_late_1',
        created_by: null,
        created_at: '2020-01-03T10:00:00Z',
      },
    ],
    user_profiles: [
      { id: 'u1', full_name: 'Chidi' },
      { id: 'u2', full_name: 'Efe' },
    ],
    products: [],
  };
  mocks.from.mockImplementation((table: string) => {
    let rows = tables[table] as { id: string }[];
    let single = false;
    const query: unknown = new Proxy(
      {},
      {
        get: (_, method: string) =>
          method === 'then'
            ? (resolve: (value: unknown) => void) =>
                resolve({
                  data: single ? rows[0] : rows,
                  count: rows.length,
                  error: null,
                })
            : (...args: unknown[]) => {
                if (table === 'credit_sales') filters.push([method, ...args]);
                if (method === 'eq' && args[0] === 'id')
                  rows = rows.filter((row) => row.id === args[1]);
                if (method === 'single') single = true;
                return query;
              },
      },
    );
    return query;
  });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === 'app_role' ? role : {},
    error: null,
  }));
});

it('marks a late debt as overdue and shows why a sale was written off', async () => {
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  expect(within(late).getByText('Overdue')).toBeInTheDocument();
  expect(within(late).getByText(/owed ₦150.00/)).toBeInTheDocument();
  expect(within(late).getByText('Note: Call first')).toBeInTheDocument();
  expect(screen.getByText('Written off: Moved away')).toBeInTheDocument();
  expect(screen.getByText(/written off ₦150.00/)).toBeInTheDocument();
  expect(screen.getAllByText(/owed/)).toHaveLength(1);
});

it('opens a sale as it is now, not as the page first showed it', async () => {
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  tables.credit_sales = [
    { ...sale, amount_paid: 120, notes: 'Paid at the shop' },
    closed,
  ];
  fireEvent.click(within(late).getByRole('button', { name: 'Edit' }));
  expect(await screen.findByLabelText('Notes')).toHaveValue('Paid at the shop');
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  fireEvent.click(within(late).getByRole('button', { name: 'Record payment' }));
  expect(await screen.findByLabelText('Amount received')).toHaveValue(80);
});

it('does not keep old totals when the new ones cannot load', async () => {
  let failing = false;
  mocks.rpc.mockImplementation(async (name: string) =>
    name === 'app_role'
      ? { data: role, error: null }
      : failing && name === 'get_report_summary'
        ? { data: null, error: new Error('offline') }
        : { data: { outstanding_credit: 150 }, error: null },
  );
  render(<CreditPage />);
  const total = (await screen.findByText('Outstanding', { selector: 'dt' }))
    .nextElementSibling;
  await waitFor(() => expect(total).toHaveTextContent('₦150.00'));
  const late = screen.getByText('Ada').closest('li')!;
  fireEvent.click(within(late).getByRole('button', { name: 'Edit' }));
  failing = true;
  fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));
  expect(
    await screen.findByText('Could not load the totals. Refresh the page.'),
  ).toBeInTheDocument();
  expect(total).toHaveTextContent('—');
});

it('filters late debts and searches with special characters kept as text', async () => {
  render(<CreditPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Overdue' }));
  await waitFor(() =>
    expect(filters).toContainEqual(['lt', 'due_date', expect.any(String)]),
  );
  fireEvent.change(screen.getByLabelText('Search'), {
    target: { value: 'a_b"c' },
  });
  await waitFor(() =>
    expect(filters).toContainEqual([
      'or',
      expect.stringContaining('customer_name.ilike."%a\\\\_b\\"c%"'),
    ]),
  );
});

it('hides write-off from cashiers but still lets them correct a sale', async () => {
  role = 'cashier';
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('app_role'));
  expect(
    within(late).queryByRole('button', { name: 'Write off' }),
  ).not.toBeInTheDocument();
  fireEvent.click(within(late).getByRole('button', { name: 'Edit' }));
  expect(await screen.findByLabelText(/Due date \(a manager/)).toBeDisabled();
});

it('asks for the missing email before it creates a payment link', async () => {
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  fireEvent.click(within(late).getByRole('button', { name: 'Payment link' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Customer email'), {
    target: { value: 'ada@example.com' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(mocks.rpc).toHaveBeenCalledWith(
      'update_credit_sale',
      expect.objectContaining({
        p_credit_sale_id: 'late',
        p_customer_email: 'ada@example.com',
        p_due_date: '2020-01-01',
      }),
    ),
  );
  expect(mocks.apiFetch).not.toHaveBeenCalled();
});

it('shows who took each payment and keeps errors inside the dialog', async () => {
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  fireEvent.click(within(late).getByRole('button', { name: 'Record payment' }));
  const dialog = await screen.findByRole('dialog');
  expect(
    await within(dialog).findByText('Recorded by Chidi'),
  ).toBeInTheDocument();
  expect(within(dialog).getByText('Recorded by Efe')).toBeInTheDocument();
  expect(
    within(dialog).getByText('Paid online with Paystack'),
  ).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText('Amount received'), {
    target: { value: '151' },
  });
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Record payment' }),
  );
  expect(within(dialog).getByRole('alert')).toHaveTextContent('₦150.00');
  expect(mocks.rpc).not.toHaveBeenCalledWith(
    'record_credit_payment',
    expect.anything(),
  );
});
