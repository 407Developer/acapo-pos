import { lagosToday } from '@/lib/format';

export type CreditSale = {
  id: string;
  customer_name: string;
  customer_email: string | null;
  product_name: string;
  quantity: number;
  total_amount: number;
  amount_paid: number;
  status: 'outstanding' | 'paid' | 'written_off';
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

export function searchFilter(term: string) {
  const pattern = term.replace(/[\\%_]/g, '\\$&').replace(/[\\"]/g, '\\$&');
  return ['customer_name', 'customer_email', 'product_name', 'notes']
    .map((column) => `${column}.ilike."%${pattern}%"`)
    .join(',');
}
