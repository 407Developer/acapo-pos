import type { Customer } from '@/lib/customers';
import { lagosToday } from '@/lib/format';

export type CreditSaleItem = {
  id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  credit_returns: {
    id: string;
    quantity: number;
    amount: number;
    refund_amount: number;
    reason: string;
    created_at: string;
  }[];
};

export type CreditSale = {
  id: string;
  customer_name: string;
  customer_email: string | null;
  customers: Customer;
  credit_sale_items: CreditSaleItem[];
  total_amount: number;
  amount_paid: number;
  status: 'outstanding' | 'paid' | 'written_off' | 'returned';
  due_date: string | null;
  notes: string | null;
  write_off_reason: string | null;
  created_at: string;
};

export const filters = {
  all: 'All',
  outstanding: 'Outstanding',
  overdue: 'Overdue',
  paid: 'Paid',
  written_off: 'Written off',
  returned: 'Returned',
};

export type Filter = keyof typeof filters;

export function saleState(sale: CreditSale) {
  return sale.status === 'outstanding' &&
    sale.due_date &&
    sale.due_date < lagosToday()
    ? 'overdue'
    : sale.status;
}

export function balance(sale: CreditSale) {
  return (
    Math.round((Number(sale.total_amount) - Number(sale.amount_paid)) * 100) /
    100
  );
}

export function keptQuantity(item: CreditSaleItem) {
  return item.credit_returns.reduce(
    (left, { quantity }) => left - quantity,
    item.quantity,
  );
}
