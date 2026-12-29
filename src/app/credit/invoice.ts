import { formatDateTime, formatDay } from '@/lib/format';
import { downloadReceipt } from '@/lib/receipt';
import { balance, type CreditSale } from './credit-sale';

export function invoiceTitle(sale: CreditSale) {
  return balance(sale) > 0 ? 'INVOICE' : 'RECEIPT';
}

export function downloadInvoice(sale: CreditSale) {
  const returned = sale.credit_sale_items
    .flatMap((item) => item.credit_returns)
    .reduce((sum, { amount }) => sum + amount, 0);
  const summary: [string, number][] = [['Total', sale.total_amount + returned]];
  if (returned) summary.push(['Goods returned', -returned]);
  summary.push(
    ['Paid', sale.amount_paid],
    [
      sale.status === 'written_off' ? 'WRITTEN OFF' : 'BALANCE DUE',
      balance(sale),
    ],
  );

  return downloadReceipt({
    title: invoiceTitle(sale),
    id: sale.id,
    customer_name: sale.customer_name,
    details: [
      `Date: ${formatDateTime(sale.created_at)}`,
      ...(sale.due_date ? [`Due: ${formatDay(sale.due_date)}`] : []),
    ],
    items: sale.credit_sale_items,
    summary,
  });
}
