import { formatDateTime, formatDay, formatNaira } from './format';

type Row = Record<string, string | number | boolean | null>;

export type AuditEntry = {
  id: string;
  table: string;
  action: string;
  old: Row | null;
  new: Row | null;
};

export type AuditEvent = {
  at: string;
  actor_id: string | null;
  actor_name: string | null;
  kind: string;
  entries: AuditEntry[];
};

export const activities: Record<string, string> = {
  sale: 'Sales',
  credit_sale: 'Credit sales',
  credit_payment: 'Credit payments',
  return: 'Returns',
  customer: 'Customers',
  expense: 'Expenses and approvals',
  restock: 'Restocking',
  stock: 'Products and stock',
  vendor: 'Vendors',
  staff: 'Staff',
  access: 'Sign-ins and PINs',
  other: 'Other',
};

const records: Record<string, string> = {
  accounts: 'account',
  approval_requests: 'expense request',
  credit_payments: 'credit payment',
  credit_returns: 'credit return',
  credit_sale_items: 'credit sale item',
  credit_sales: 'credit sale',
  customers: 'customer',
  expenses: 'expense',
  ledger_entries: 'ledger entry',
  products: 'product',
  restock_orders: 'restock order',
  sale_returns: 'return',
  stock_movements: 'stock movement',
  transaction_items: 'sale item',
  transactions: 'sale',
  user_profiles: 'staff member',
  vendors: 'vendor',
};

const accessTitles: Record<string, string> = {
  LOGIN: 'Signed in',
  LOGIN_FAILED: 'Wrong password reported at login',
  PIN_FAILED: 'Entered a wrong PIN',
  PIN_LOCKED: 'Blocked for a while after too many PIN attempts',
};

const verbs: Record<string, string> = {
  INSERT: 'Added',
  UPDATE: 'Changed',
  DELETE: 'Deleted',
};

const labels: Record<string, string> = {
  borrowed_from_acc2b: 'Taken from ACC_2B',
  debit_primary: 'Taken from main account',
  debit_secondary: 'Taken from ACC_2B',
  expense_amount: 'Share for expenses',
  funds_debited: 'Money taken from accounts',
  is_loan_from_acc2b: 'Borrowed from ACC_2B',
  sku: 'SKU',
};

const money =
  /^(balance|amount|.*_amount|.*_price|unit_cost|total_cost|credit_limit|amount_.*|cost_received|debit_.*|borrowed_from_acc2b)$/;
const hidden =
  /^(id|created_at|checkout_key|cost_estimated|pin_attempts|sale_key)$|_id$/;

function label(field: string) {
  const words = labels[field] ?? field.replaceAll('_', ' ');
  return words[0].toUpperCase() + words.slice(1);
}

function show(field: string, value: Row[string] | undefined) {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (money.test(field)) return formatNaira(Number(value));
  if (field === 'due_date') return formatDay(String(value));
  if (field.endsWith('_at')) return formatDateTime(String(value));
  if (/^(status|payment_status|role|movement_type|source)$/.test(field))
    return String(value).replaceAll('_', ' ');
  return String(value);
}

function changedFields({ old, new: now }: AuditEntry) {
  return Object.keys(now ?? {}).filter(
    (field) =>
      !hidden.test(field) &&
      JSON.stringify(old?.[field]) !== JSON.stringify(now?.[field]),
  );
}

export function entryTitle(entry: AuditEntry) {
  if (entry.table === 'access')
    return accessTitles[entry.action] ?? entry.action;
  const row = entry.new ?? entry.old ?? {};
  const name =
    row.product_name ?? row.customer_name ?? row.full_name ?? row.name;
  return [
    verbs[entry.action] ?? entry.action,
    records[entry.table] ?? entry.table.replaceAll('_', ' '),
    name,
  ]
    .filter(Boolean)
    .join(' ');
}

export function entryLines(entry: AuditEntry) {
  if (entry.action === 'UPDATE') {
    const lines = changedFields(entry).map(
      (field) =>
        `${label(field)}: ${show(field, entry.old?.[field])} → ${show(field, entry.new?.[field])}`,
    );
    return lines.length
      ? lines
      : [
          'No visible change. PINs and bank account numbers are never kept here.',
        ];
  }
  return Object.entries(entry.new ?? entry.old ?? {})
    .filter(([field, value]) => !hidden.test(field) && value !== null)
    .map(([field, value]) => `${label(field)}: ${show(field, value)}`);
}

export function eventNote({ entries }: AuditEvent) {
  for (const { action, table, old, new: row } of entries) {
    if (table === 'credit_sales' && action === 'UPDATE') {
      if (row?.status === 'written_off' && old?.status !== 'written_off')
        return row.write_off_reason;
    } else if (action === 'INSERT') {
      const note = row?.reason ?? row?.note ?? row?.notes;
      if (note) return note;
    }
  }
  return null;
}

export function eventTitle({ kind, entries }: AuditEvent) {
  const find = (table: string, action?: string) =>
    entries.find((e) => e.table === table && (!action || e.action === action));
  const goods = (row: Row | null | undefined) =>
    `${row?.quantity} × ${row?.product_name ?? 'a product'}`;
  const generic = () => entryTitle(entries[0]);
  const deleted = find('products', 'DELETE') ?? find('vendors', 'DELETE');
  if (deleted) return entryTitle(deleted);

  if (kind === 'sale') {
    const sale = find('transactions');
    if (!sale || !find('transaction_items', 'INSERT')) return generic();
    const items = entries
      .filter((e) => e.table === 'transaction_items')
      .map((e) => goods(e.new));
    const total =
      find('transactions', 'UPDATE')?.new?.amount_received ??
      sale.new?.amount_received;
    return `Sold ${items.join(', ')} to ${sale.new?.customer_name || 'a walk-in customer'} for ${show('amount', total)}`;
  }

  if (kind === 'credit_sale') {
    const sale = find('credit_sales')!;
    if (sale.action === 'INSERT') {
      const items = entries.filter((e) => e.table === 'credit_sale_items');
      const given = (items.length ? items : [sale])
        .map((e) => goods(e.new))
        .join(', ');
      return `Gave ${given} to ${sale.new?.customer_name} on credit for ${show('amount', sale.new?.total_amount)}`;
    }
    if (
      sale.new?.status === 'written_off' &&
      sale.old?.status !== 'written_off'
    )
      return `Wrote off ${formatNaira(Number(sale.new.total_amount) - Number(sale.new.amount_paid))} owed by ${sale.new.customer_name}`;
    return `${verbs[sale.action]} ${(sale.old ?? sale.new)?.customer_name}’s credit sale`;
  }

  if (kind === 'credit_payment') {
    const payment = find('credit_payments')!;
    const customer = find('credit_sales')?.new?.customer_name ?? 'a customer';
    return `Received ${show('amount', payment.new?.amount)} from ${customer} for goods on credit`;
  }

  if (kind === 'return') {
    const returned = find('credit_returns')?.new;
    if (returned) {
      const customer = find('credit_sales')?.new?.customer_name ?? 'A customer';
      const refund = Number(returned.refund_amount)
        ? `, ${show('amount', returned.refund_amount)} to refund`
        : '';
      return `${customer} returned ${goods(returned)} bought on credit${refund}`;
    }
    const { new: row } = find('sale_returns')!;
    return `Recorded a return of ${goods(row)}, ${show('amount', row?.refund_amount)} to refund`;
  }

  if (kind === 'customer') return entryTitle(find('customers')!);

  if (kind === 'expense') {
    const request = find('approval_requests');
    const row = (request ?? entries[0]).new;
    const what = `${show('amount', row?.amount)}: ${row?.description}`;
    if (!request) return `Recorded an expense of ${what}`;
    if (request.action === 'INSERT') return `Asked for ${what}`;
    if (request.old?.status === 'pending' && row?.status !== 'pending')
      return `${label(String(row?.status))} ${what}`;
    if (request.old?.payment_status !== row?.payment_status)
      return payoutTitle(row?.payment_status, what);
    return `Changed the request for ${what}`;
  }

  if (kind === 'restock') {
    const order = find('restock_orders')!;
    const row = order.new ?? order.old;
    const what = `${show('amount', row?.total_amount)} for ${goods(row)}`;
    if (order.action === 'INSERT')
      return `Received ${goods(row)} from ${row?.vendor_name || 'a vendor'}, cost ${show('amount', row?.total_amount)}`;
    if (order.old?.payment_status !== order.new?.payment_status)
      return payoutTitle(row?.payment_status, what);
    return `Changed the restock of ${goods(row)}`;
  }

  if (kind === 'stock') {
    const movement = find('stock_movements');
    if (movement?.new) {
      const change = Number(movement.new.quantity_change);
      return `${change < 0 ? 'Removed' : 'Added'} ${Math.abs(change)} × ${movement.new.product_name} ${change < 0 ? 'from' : 'to'} stock`;
    }
  }

  if (kind === 'staff') {
    const { action, old, new: now } = find('user_profiles')!;
    if (action === 'INSERT')
      return `Added ${now?.full_name} to the team as ${now?.role}`;
    if (action === 'UPDATE' && old?.role !== now?.role)
      return `Changed ${now?.full_name} from ${old?.role} to ${now?.role}`;
  }

  return generic();
}

function payoutTitle(status: Row[string] | undefined, what: string) {
  if (status === 'manual') return `Confirmed manual payment of ${what}`;
  if (status === 'processing') return `Started a payout of ${what}`;
  if (status === 'paid') return `Payout completed: ${what}`;
  return `Payout ${show('status', status)}, money returned to accounts: ${what}`;
}

export function actorName(event: AuditEvent) {
  if (event.actor_name) return event.actor_name;
  return event.actor_id ? 'Former staff member' : 'System or online payment';
}

function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function auditCsv(events: AuditEvent[]) {
  const rows = events.map((event) => [
    formatDateTime(event.at),
    actorName(event),
    activities[event.kind] ?? event.kind,
    eventTitle(event),
    String(eventNote(event) ?? ''),
    event.entries
      .filter((entry) => entry.table !== 'access')
      .map((entry) => `${entryTitle(entry)} (${entryLines(entry).join('; ')})`)
      .join('\n'),
  ]);
  return (
    '\uFEFF' +
    [
      [
        'Date (Lagos)',
        'Staff',
        'Activity',
        'What happened',
        'Reason or note',
        'Details',
      ],
      ...rows,
    ]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n')
  );
}
