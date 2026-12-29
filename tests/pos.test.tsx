// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  download: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock('@/lib/receipt', () => ({ downloadReceipt: mocks.download }));
import PosPage from '@/app/pos/page';
const products = [
  { id: 'rice', name: 'Rice', sell_price: 100, stock_quantity: 10 },
  { id: 'oil', name: 'Oil', sell_price: 50, stock_quantity: 5 },
];
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.from.mockImplementation((table: string) => {
    const data =
      table === 'products'
        ? products
        : table === 'transactions'
          ? {
              id: 'returned-id',
              customer_name: 'Ada',
              amount_received: 250,
              created_at: new Date().toISOString(),
            }
          : [
              { product_name: 'Rice', quantity: 2, unit_price: 100 },
              { product_name: 'Oil', quantity: 1, unit_price: 50 },
            ];
    const chain = {
      select: vi.fn(),
      eq: vi.fn(),
      order: vi.fn(),
      single: vi.fn(),
      then: (resolve: (value: unknown) => void) =>
        Promise.resolve({ data }).then(resolve),
    };
    chain.select.mockReturnValue(chain);
    chain.eq.mockReturnValue(chain);
    chain.order.mockResolvedValue({ data });
    chain.single.mockResolvedValue({ data });
    return chain;
  });
  mocks.rpc.mockResolvedValue({ data: 'returned-id', error: null });
});
it('combines products in one checkout and loads the exact returned transaction receipt', async () => {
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
        id: 'returned-id',
        summary: [['TOTAL', 250]],
      }),
    ),
  );
  expect(mocks.rpc).toHaveBeenCalledWith(
    'process_checkout_cart',
    expect.objectContaining({
      p_customer_name: 'Ada',
      p_items: [
        { product_id: 'rice', quantity: 2 },
        { product_id: 'oil', quantity: 1 },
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
