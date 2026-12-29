import { searchFilter } from './search';

export type Customer = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  credit_limit: number | null;
  notes: string | null;
};

export type CustomerBalance = Customer & { owed: number; overdue: number };

export function customerFilter(term: string) {
  const isPhone = /^[+\d\s()-]+$/.test(term);
  return searchFilter(
    ['name', 'phone', 'email'],
    isPhone ? term.replace(/[\s()-]/g, '') : term,
  );
}
