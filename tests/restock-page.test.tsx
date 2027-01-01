// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { table } from './helpers/table';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock('@/lib/api-client', () => ({ apiFetch: vi.fn() }));
import RestockPage from '@/app/restock/page';
import InventoryPage from '@/app/inventory/page';

const product = (stock_quantity: number) => ({
  id: 'p1',
  name: 'Vinyl tiles',
  sku: 'V1',
  cost_price: 100,
  sell_price: 150,
  stock_quantity,
});
let rows: Record<string, Record<string, unknown>[]>;
const needed = () =>
  within(
    screen
      .getByRole('heading', { name: 'Restock needed' })
      .closest('div') as HTMLElement,
  );
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn();
  rows = {
    organizations: [{ id: 'org1', online_payments: true }],
    products: [product(8)],
    vendors: [],
    restock_orders: [],
    restock_needs: [],
    stock_movements: [],
  };
  mocks.from.mockImplementation((name: string) => table(rows[name]));
});

it('lists sold units that are not replaced yet, whatever the stock level', async () => {
  rows.products = [product(500)];
  rows.restock_needs = [{ product_id: 'p1', quantity: 1200 }];
  render(<RestockPage />);
  await wait(100);
  expect(needed().getByText('1,200')).toBeInTheDocument();
  rows.products = [product(1500)];
  rows.restock_needs = [{ product_id: 'p1', quantity: 200 }];
  await wait(10000);
  expect(needed().getByText('200')).toBeInTheDocument();
  rows.products = [product(1700)];
  rows.restock_needs = [];
  await wait(10000);
  expect(needed().queryByText('Vinyl tiles')).not.toBeInTheDocument();
  expect(
    needed().getByText('Nothing to restock right now.'),
  ).toBeInTheDocument();
});

it('puts the biggest need first and keeps low stock on the list', async () => {
  rows.products = [
    { ...product(3), id: 'low', name: 'Low grout' },
    { ...product(90), id: 'few', name: 'Few sold' },
    { ...product(90), id: 'many', name: 'Many sold' },
    { ...product(90), id: 'none', name: 'None sold' },
  ];
  rows.restock_needs = [
    { product_id: 'few', quantity: 2 },
    { product_id: 'many', quantity: 40 },
  ];
  render(<RestockPage />);
  await wait(100);
  const listed = needed()
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0].textContent);
  expect(listed).toEqual(['Many sold', 'Few sold', 'Low grout']);
  expect(needed().getByText('3 · Low')).toBeInTheDocument();
});

it('fills the form with the units still to restock', async () => {
  rows.restock_needs = [{ product_id: 'p1', quantity: 20 }];
  render(<RestockPage />);
  await wait(100);
  fireEvent.click(needed().getByRole('button', { name: 'Restock' }));
  expect(screen.getByDisplayValue('20')).toBeInTheDocument();
});

it('shows received goods apart from a payment that is still due', async () => {
  rows.restock_orders = [
    {
      id: 'o1',
      vendor_id: null,
      vendor_name: null,
      product_name: 'Vinyl tiles',
      quantity: 100,
      unit_cost: 100,
      total_amount: 10000,
      borrowed_from_acc2b: 0,
      payment_status: 'pending',
      created_at: new Date().toISOString(),
    },
  ];
  render(<RestockPage />);
  await wait(100);
  const order = screen.getByText('₦10,000.00').closest('tr') as HTMLElement;
  expect(within(order).getByText('Received')).toBeInTheDocument();
  expect(within(order).getByText('Not paid yet')).toBeInTheDocument();
});

it('calls the same stock low in Inventory and updates it without a reload', async () => {
  render(<InventoryPage />);
  await wait(100);
  expect(screen.getByText('8 · Low')).toBeInTheDocument();
  rows.products = [product(108)];
  await wait(10000);
  expect(screen.getByText('108')).toBeInTheDocument();
});
