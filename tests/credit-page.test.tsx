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
  download: vi.fn(),
  query: '',
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock('@/lib/api-client', () => ({ apiFetch: mocks.apiFetch }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock('@/lib/receipt', () => ({ downloadReceipt: mocks.download }));
import CreditPage from '@/app/credit/page';

const sale = {
  id: 'late',
  customer_name: 'Ada',
  customer_email: null,
  customers: {
    id: 'c1',
    name: 'Ada',
    phone: '08031234567',
    email: null,
    credit_limit: 500,
    notes: null,
  },
  credit_sale_items: [
    {
      id: 'i1',
      product_name: 'Rice',
      quantity: 2,
      unit_price: 100,
      credit_returns: [],
    },
  ],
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
  mocks.query = '';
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
    organizations: [{ id: 'org1', online_payments: true }],
    user_profiles: [
      { id: 'u1', full_name: 'Chidi' },
      { id: 'u2', full_name: 'Efe' },
    ],
    products: [
      { id: 'rice', name: 'Rice', sell_price: 100, stock_quantity: 5 },
      { id: 'beans', name: 'Beans', sell_price: 50, stock_quantity: 5 },
    ],
    list_customers: [{ ...sale.customers, owed: 150, overdue: 150 }],
  };
  function read(table: string) {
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
                if (['single', 'maybeSingle'].includes(method)) single = true;
                return query;
              },
      },
    );
    return query;
  }
  mocks.from.mockImplementation(read);
  mocks.rpc.mockImplementation((name: string) =>
    name === 'list_customers'
      ? read(name)
      : Promise.resolve({
          data: name === 'app_role' ? role : {},
          error: null,
        }),
  );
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

it('asks for the missing email and keeps the other customer details', async () => {
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  fireEvent.click(within(late).getByRole('button', { name: 'Payment link' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/^Email/), {
    target: { value: 'ada@example.com' },
  });
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Save customer' }),
  );
  await waitFor(() =>
    expect(mocks.rpc).toHaveBeenCalledWith('save_customer', {
      p_id: 'c1',
      p_name: 'Ada',
      p_phone: '08031234567',
      p_email: 'ada@example.com',
      p_credit_limit: 500,
      p_notes: null,
    }),
  );
  expect(mocks.apiFetch).not.toHaveBeenCalled();
});

it('gives several products to a customer found by search, once per try', async () => {
  render(<CreditPage />);
  fireEvent.change(await screen.findByLabelText('Customer'), {
    target: { value: 'ad' },
  });
  const matches = await screen.findByRole('list', {
    name: 'Matching customers',
  });
  fireEvent.click(within(matches).getByRole('button', { name: /Ada/ }));
  expect(screen.getByText(/owes ₦150.00 · limit ₦500.00/)).toBeInTheDocument();
  await screen.findAllByRole('option', { name: /Rice/ });
  fireEvent.change(screen.getByLabelText('Product'), {
    target: { value: 'rice' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add another product' }));
  fireEvent.change(screen.getAllByLabelText('Product')[1], {
    target: { value: 'beans' },
  });
  fireEvent.change(screen.getAllByLabelText('Quantity')[1], {
    target: { value: '3' },
  });
  expect(screen.getByText('Total: ₦250.00')).toBeInTheDocument();

  const sales = () =>
    mocks.rpc.mock.calls.filter(([name]) => name === 'record_credit_sale');
  const normal = mocks.rpc.getMockImplementation()!;
  mocks.rpc.mockImplementation((name: string) =>
    name === 'record_credit_sale'
      ? Promise.resolve({ data: null, error: { message: 'No connection' } })
      : normal(name),
  );
  const record = screen.getByRole('button', { name: 'Record credit sale' });
  fireEvent.click(record);
  expect(await screen.findByText('No connection')).toBeInTheDocument();
  mocks.rpc.mockImplementation(normal);
  fireEvent.click(record);
  expect(await screen.findByText(/Credit sale recorded/)).toBeInTheDocument();
  expect(sales()).toHaveLength(2);
  expect(sales()[0][1]).toEqual({
    p_items: [
      { product_id: 'rice', quantity: 1 },
      { product_id: 'beans', quantity: 3 },
    ],
    p_customer_id: 'c1',
    p_due_date: null,
    p_notes: null,
    p_key: expect.any(String),
  });
  expect(sales()[1][1]).toEqual(sales()[0][1]);
  expect(
    screen.queryByRole('list', { name: 'Matching customers' }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText('Customer')).toHaveValue('');

  fireEvent.click(record);
  expect(await screen.findByText('Choose a customer')).toBeInTheDocument();
  expect(screen.queryByText(/Credit sale recorded/)).not.toBeInTheDocument();
});

it('tells the manager how much to give back for returned goods', async () => {
  tables.credit_sales = [{ ...sale, amount_paid: 150 }];
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  fireEvent.click(
    await within(late).findByRole('button', { name: 'Return goods' }),
  );
  const dialog = await screen.findByRole('dialog');
  expect(
    within(dialog).getByText(
      '₦50.00 comes off what the customer owes. Give back ₦50.00.',
    ),
  ).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText('Reason'), {
    target: { value: 'Torn bag' },
  });
  fireEvent.click(within(dialog).getByLabelText(/back in stock/));
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Record return' }),
  );
  await waitFor(() =>
    expect(mocks.rpc).toHaveBeenCalledWith('record_credit_return', {
      p_item_id: 'i1',
      p_quantity: 1,
      p_reason: 'Torn bag',
      p_restock: false,
      p_refund: 50,
      p_key: expect.any(String),
    }),
  );
});

it('shows the new stock in the sale form after goods come back', async () => {
  render(<CreditPage />);
  await screen.findByRole('option', { name: /Rice.*Stock: 5/ });
  const late = screen.getByText('Ada').closest('li')!;
  fireEvent.click(
    await within(late).findByRole('button', { name: 'Return goods' }),
  );
  fireEvent.change(await screen.findByLabelText('Reason'), {
    target: { value: 'Torn bag' },
  });
  tables.products = [
    { id: 'rice', name: 'Rice', sell_price: 100, stock_quantity: 6 },
  ];
  fireEvent.click(await screen.findByRole('button', { name: 'Record return' }));
  expect(
    await screen.findByRole('option', { name: /Rice.*Stock: 6/ }),
  ).toBeInTheDocument();
});

it('says so when the goods came back while the page was open', async () => {
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  const button = await within(late).findByRole('button', {
    name: 'Return goods',
  });
  tables.credit_sales = [
    {
      ...sale,
      status: 'returned',
      total_amount: 0,
      amount_paid: 0,
      credit_sale_items: [
        {
          ...sale.credit_sale_items[0],
          credit_returns: [
            { id: 'r1', quantity: 2, amount: 200, refund_amount: 50 },
          ],
        },
      ],
    },
  ];
  fireEvent.click(button);
  expect(
    await screen.findByText('These goods were already returned'),
  ).toBeInTheDocument();
  expect(await screen.findByText(/2 returned/)).toBeInTheDocument();
});

it('puts a payment made since the page opened on the invoice', async () => {
  render(<CreditPage />);
  const late = (await screen.findByText('Ada')).closest('li')!;
  tables.credit_sales = [{ ...sale, amount_paid: 120 }];
  fireEvent.click(within(late).getByRole('button', { name: 'Invoice' }));
  await waitFor(() =>
    expect(mocks.download).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: [
          ['Total', 200],
          ['Paid', 120],
          ['BALANCE DUE', 80],
        ],
      }),
    ),
  );
});

it('makes an invoice that shows returned goods and the balance', async () => {
  tables.credit_sales = [
    {
      ...sale,
      total_amount: 100,
      credit_sale_items: [
        {
          ...sale.credit_sale_items[0],
          credit_returns: [
            { id: 'r1', quantity: 1, amount: 100, refund_amount: 0 },
          ],
        },
      ],
    },
  ];
  render(<CreditPage />);
  expect(await screen.findByText(/1 returned/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
  await waitFor(() =>
    expect(mocks.download).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'INVOICE',
        customer_name: 'Ada',
        summary: [
          ['Total', 200],
          ['Goods returned', -100],
          ['Paid', 50],
          ['BALANCE DUE', 50],
        ],
      }),
    ),
  );
});

it('shows one customer when opened from the customers page', async () => {
  mocks.query = 'customer=c1';
  render(<CreditPage />);
  expect(
    await screen.findByRole('link', { name: 'Show all customers' }),
  ).toHaveAttribute('href', '/credit');
  expect(filters).toContainEqual(['eq', 'customer_id', 'c1']);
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

it('does not ask for a written-off debt on the invoice', async () => {
  tables.credit_sales = [{ ...sale, status: 'written_off' }];
  render(<CreditPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Invoice' }));
  await waitFor(() => expect(mocks.download).toHaveBeenCalled());
  expect(mocks.download.mock.calls[0][0].summary).toContainEqual([
    'WRITTEN OFF',
    150,
  ]);
});
