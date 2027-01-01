// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import './helpers/dialog';
import { table } from './helpers/table';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (name: string) =>
      table(
        name === 'products'
          ? [
              {
                id: 'p1',
                name: 'Epoxy Coating Kit 5L',
                sku: 'EPX-KIT-05',
                cost_price: 10000,
                sell_price: 40000,
                stock_quantity: 281,
              },
            ]
          : name === 'vendors'
            ? [
                {
                  id: 'v1',
                  name: 'Ada Supplies',
                  phone: '08030000000',
                  email: 'ada@example.com',
                  bank_name: 'GTBank',
                  bank_code: '058',
                  account_number: '0123456789',
                  account_name: 'ADA SUPPLIES',
                  notes: 'Pays on Friday',
                },
              ]
            : [],
      ),
    channel: () => ({ on: () => ({ subscribe: vi.fn() }) }),
    removeChannel: vi.fn(),
  },
}));
vi.mock('@/lib/api-client', () => ({ apiFetch: mocks.apiFetch }));
import ExpensesPage from '@/app/expenses/page';
import InventoryPage from '@/app/inventory/page';
import VendorsPage from '@/app/vendors/page';

afterEach(cleanup);

function expectNamedBoxes(boxes: Record<string, string>) {
  for (const [name, value] of Object.entries(boxes)) {
    expect(screen.getByText(name, { selector: 'label' })).toBeVisible();
    expect(screen.getByLabelText(name)).toHaveDisplayValue(value);
  }
}

it('names every box while a product is edited', async () => {
  render(<InventoryPage />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Edit Epoxy Coating Kit 5L' }),
  );
  expectNamedBoxes({
    'Product name': 'Epoxy Coating Kit 5L',
    'SKU (product code)': 'EPX-KIT-05',
    'Cost price (₦)': '10000',
    'Sell price (₦)': '40000',
    'Stock quantity (change it in Returns & Adjustments)': '281',
  });
});

it('names every box while a vendor is edited', async () => {
  mocks.apiFetch.mockRejectedValue(new Error('No bank list'));
  render(<VendorsPage />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Edit Ada Supplies' }),
  );
  expectNamedBoxes({
    'Vendor / business name': 'Ada Supplies',
    Phone: '08030000000',
    Email: 'ada@example.com',
    'Bank name': 'GTBank',
    'Bank code': '058',
    'Account number': '0123456789',
    'Account name (auto-filled)': 'ADA SUPPLIES',
    'Notes (optional)': 'Pays on Friday',
  });
});

it('names every box after an expense is typed', async () => {
  render(<ExpensesPage />);
  const typed = {
    Category: 'Fuel',
    Description: 'Generator',
    'Amount (₦)': '5000',
  };
  await screen.findByRole('button', { name: 'Record Expense' });
  for (const [name, value] of Object.entries(typed))
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  expectNamedBoxes(typed);
});

it.each([
  [InventoryPage, 'Product', 'All fields are required'],
  [VendorsPage, 'Vendor', 'Vendor name is required'],
])(
  'says inside the open form what is missing: %#',
  async (Page, kind, text) => {
    mocks.apiFetch.mockRejectedValue(new Error('No bank list'));
    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: `Add ${kind}` }));
    const form = screen.getByRole('dialog');
    fireEvent.click(within(form).getByRole('button', { name: `Save ${kind}` }));
    expect(within(form).getByRole('alert')).toHaveTextContent(text);
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(text)).not.toBeInTheDocument();
  },
);
