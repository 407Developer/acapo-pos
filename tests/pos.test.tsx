// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { table } from './helpers/table';
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  download: vi.fn(),
  session: { user: { id: 'ada' }, access_token: 'ada-token' },
  getSession: vi.fn(),
  sentAs: [] as string[],
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => table(products),
    rpc: (...args: unknown[]) => {
      const answer = mocks.rpc(...args);
      return Object.assign(answer, {
        setHeader: (_name: string, value: string) => {
          mocks.sentAs.push(value);
          return answer;
        },
      });
    },
    auth: { getSession: mocks.getSession },
  },
  signedInUser: () => mocks.session.user.id,
}));
vi.mock('@/lib/receipt', () => ({ downloadReceipt: mocks.download }));
import PosPage from '@/app/pos/page';
import OfflineStatus from '@/components/OfflineStatus';
const products = [
  { id: 'rice', name: 'Rice', sell_price: 100, stock_quantity: 10 },
  { id: 'oil', name: 'Oil', sell_price: 50, stock_quantity: 5 },
];
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.sentAs = [];
  mocks.session = { user: { id: 'ada' }, access_token: 'ada-token' };
  mocks.rpc.mockResolvedValue({ error: null, status: 200 });
  mocks.getSession.mockImplementation(async () => ({
    data: { session: mocks.session },
  }));
});
it('combines products in one checkout and prints a receipt with the number of the sale', async () => {
  render(<PosPage />);
  await screen.findByLabelText('Customer name');
  fireEvent.change(screen.getByLabelText('Customer name'), {
    target: { value: 'Ada' },
  });
  fireEvent.change(screen.getByLabelText('Product'), {
    target: { value: 'rice' },
  });
  fireEvent.change(screen.getByLabelText('Quantity'), {
    target: { value: '2' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
  fireEvent.change(screen.getByLabelText('Product'), {
    target: { value: 'oil' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Checkout & print receipt' }),
  );
  await waitFor(() =>
    expect(mocks.download).toHaveBeenCalledWith(
      expect.objectContaining({
        id: mocks.rpc.mock.calls[0][1].p_checkout_key,
        items: [
          expect.objectContaining({ product_name: 'Rice', unit_price: 100 }),
          expect.objectContaining({ product_name: 'Oil', unit_price: 50 }),
        ],
        summary: [['TOTAL', 250]],
      }),
    ),
  );
  expect(mocks.rpc).toHaveBeenCalledWith(
    'process_checkout_cart',
    expect.objectContaining({
      p_customer_name: 'Ada',
      p_items: [
        { product_id: 'rice', quantity: 2, unit_price: 100 },
        { product_id: 'oil', quantity: 1, unit_price: 50 },
      ],
    }),
  );
});
it('rejects fractional quantities before checkout', async () => {
  render(<PosPage />);
  await screen.findByLabelText('Product');
  fireEvent.change(screen.getByLabelText('Product'), {
    target: { value: 'rice' },
  });
  fireEvent.change(screen.getByLabelText('Quantity'), {
    target: { value: '1.5' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(screen.getByRole('status')).toHaveTextContent('whole quantity');
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('retains the checkout idempotency key after a failed request', async () => {
  mocks.rpc.mockResolvedValue({ error: { message: 'Connection lost' } });
  render(<PosPage />);
  await screen.findByLabelText('Product');
  fireEvent.change(screen.getByLabelText('Customer name'), {
    target: { value: 'Ada' },
  });
  fireEvent.change(screen.getByLabelText('Product'), {
    target: { value: 'rice' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Checkout & print receipt' }),
  );
  await screen.findByText('Connection lost');
  fireEvent.click(
    screen.getByRole('button', { name: 'Checkout & print receipt' }),
  );
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
  expect(mocks.rpc.mock.calls[0][1].p_checkout_key).toBe(
    mocks.rpc.mock.calls[1][1].p_checkout_key,
  );
});

const till = (
  <>
    <OfflineStatus userId="ada" onRefresh={() => {}} />
    <PosPage />
  </>
);
async function sellTwoRice() {
  cleanup();
  render(till);
  fireEvent.change(await screen.findByLabelText('Customer name'), {
    target: { value: 'Ada' },
  });
  fireEvent.change(screen.getByLabelText('Product'), {
    target: { value: 'rice' },
  });
  fireEvent.change(screen.getByLabelText('Quantity'), {
    target: { value: '2' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Checkout & print receipt' }),
  );
}
const noInternet = { error: { message: 'No internet', code: '' }, status: 0 };
const internetReturns = () => fireEvent(window, new Event('online'));

it('keeps a sale on the device without internet and sends it once when the internet returns', async () => {
  mocks.rpc.mockResolvedValue(noInternet);
  await sellTwoRice();
  expect(
    await screen.findByText(/1 sale is saved on this device/),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('option', { name: 'Rice · ₦100 · 8 left' }),
  ).toBeInTheDocument();
  await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce());
  const key = mocks.rpc.mock.calls[0][1].p_checkout_key;

  mocks.rpc.mockResolvedValue({ error: null, status: 200 });
  internetReturns();
  await waitFor(() =>
    expect(screen.queryByText(/saved on this device and/)).toBeNull(),
  );
  expect(mocks.rpc).toHaveBeenLastCalledWith('process_checkout_cart', {
    p_items: [{ product_id: 'rice', quantity: 2, unit_price: 100 }],
    p_customer_name: 'Ada',
    p_checkout_key: key,
    p_sold_at: expect.any(String),
  });
  const calls = mocks.rpc.mock.calls.length;
  internetReturns();
  expect(mocks.rpc).toHaveBeenCalledTimes(calls);
});

it('shows a saved sale that the server refuses, and lets staff try again or remove it', async () => {
  mocks.rpc.mockResolvedValue(noInternet);
  await sellTwoRice();
  await screen.findByText(/1 sale is saved on this device/);

  const message = 'Prices have changed.';
  mocks.rpc.mockResolvedValue({
    error: { message, code: 'P0001' },
    status: 400,
  });
  internetReturns();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The sale of ₦200.00 to Ada was not recorded. Prices have changed.',
  );
  expect(
    screen.getByRole('option', { name: 'Rice · ₦100 · 10 left' }),
  ).toBeInTheDocument();

  const calls = mocks.rpc.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() =>
    expect(mocks.rpc.mock.calls.length).toBeGreaterThan(calls),
  );
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps a saved sale when the session has ended or the server is down', async () => {
  mocks.rpc.mockResolvedValue(noInternet);
  await sellTwoRice();
  await screen.findByText(/1 sale is saved on this device/);
  for (const [status, code] of [
    [401, 'PGRST301'],
    [503, ''],
  ]) {
    mocks.rpc.mockClear();
    mocks.rpc.mockResolvedValue({ error: { message: 'No', code }, status });
    internetReturns();
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
  }
  expect(
    screen.getByText(/1 sale is saved on this device/),
  ).toBeInTheDocument();
});

it('sends each saved sale only as the cashier who made it', async () => {
  mocks.rpc.mockResolvedValue(noInternet);
  await sellTwoRice();
  await screen.findByText(/1 sale is saved on this device/);
  await sellTwoRice();
  await screen.findByText(/2 sales are saved on this device/);

  mocks.sentAs = [];
  mocks.rpc.mockClear();
  mocks.rpc.mockImplementation(async () => {
    mocks.session = { user: { id: 'bola' }, access_token: 'bola-token' };
    return { error: null, status: 200 };
  });
  internetReturns();
  expect(
    await screen.findByText(/1 sale is saved on this device/),
  ).toBeInTheDocument();
  await act(async () => internetReturns());
  expect(mocks.sentAs).toEqual(['Bearer ada-token']);
});

it('does not send a saved sale that was removed in another tab', async () => {
  mocks.rpc.mockResolvedValue(noInternet);
  await sellTwoRice();
  await screen.findByText(/1 sale is saved on this device/);
  await sellTwoRice();
  await screen.findByText(/2 sales are saved on this device/);

  let answer: (value: unknown) => void = () => {};
  mocks.rpc.mockClear();
  mocks.rpc.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  internetReturns();
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
  const first = mocks.rpc.mock.calls[0][1].p_checkout_key;
  const other = Object.keys(localStorage).find(
    (name) => name.startsWith('waiting-sale:') && !name.endsWith(first),
  )!;
  localStorage.removeItem(other);
  await act(async () => answer({ error: null, status: 200 }));
  expect(screen.queryByText(/saved on this device/)).toBeNull();
  expect(mocks.rpc).toHaveBeenCalledOnce();
});

it.each(['removed', 'refused'])(
  'does not send a saved sale that was %s in another tab while the session loads',
  async (change) => {
    mocks.rpc.mockResolvedValue(noInternet);
    await sellTwoRice();
    await screen.findByText(/1 sale is saved on this device/);
    await sellTwoRice();
    await screen.findByText(/2 sales are saved on this device/);
    const sales = Object.entries(localStorage)
      .filter(([name]) => name.startsWith('waiting-sale:'))
      .map(([name, sale]) => ({ name, ...JSON.parse(sale) }))
      .sort((a, b) => a.soldAt.localeCompare(b.soldAt));

    let answer: (value: unknown) => void = () => {};
    mocks.rpc.mockClear();
    mocks.rpc.mockResolvedValue({ error: null, status: 200 });
    mocks.getSession.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    internetReturns();
    const [{ name, ...sale }, other] = sales;
    if (change === 'removed') localStorage.removeItem(name);
    else localStorage.setItem(name, JSON.stringify({ ...sale, refused: 'No' }));
    await act(async () => answer({ data: { session: mocks.session } }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
    expect(mocks.rpc.mock.calls.map(([, sent]) => sent.p_checkout_key)).toEqual(
      [other.key],
    );
  },
);

it('keeps the sale when the app closes before the server answers', async () => {
  mocks.rpc.mockReturnValue(new Promise(() => {}));
  await sellTwoRice();
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
  expect(screen.queryByText(/saved on this device/)).toBeNull();
  const key = mocks.rpc.mock.calls[0][1].p_checkout_key;
  cleanup();

  vi.resetModules();
  const { default: Reopened } = await import('@/components/OfflineStatus');
  mocks.rpc.mockClear();
  mocks.rpc.mockResolvedValue({ error: null, status: 200 });
  render(<Reopened userId="ada" onRefresh={() => {}} />);
  await waitFor(() =>
    expect(mocks.rpc).toHaveBeenCalledWith(
      'process_checkout_cart',
      expect.objectContaining({ p_checkout_key: key }),
    ),
  );
});

it('keeps the cart, and no saved sale, when the server refuses a checkout', async () => {
  mocks.rpc.mockResolvedValue({
    error: { message: 'Insufficient stock', code: 'P0001' },
    status: 400,
  });
  await sellTwoRice();
  expect(await screen.findByText('Insufficient stock')).toBeInTheDocument();
  expect(screen.getByText('Cart · 1 item(s)')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(/saved on this device/)).toBeNull();
});
