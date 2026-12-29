const naira = new Intl.NumberFormat('en-NG', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const day = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});
const dateTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Lagos',
});
const lagosDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Lagos',
});

export function formatNaira(amount: number | string) {
  return `₦${naira.format(Number(amount))}`;
}

export function formatDay(date: string) {
  return day.format(new Date(date));
}

export function formatDateTime(timestamp: string) {
  return dateTime.format(new Date(timestamp));
}

export function lagosToday() {
  return lagosDate.format(new Date());
}

export function errorText(error: unknown, fallback: string) {
  return error && typeof error === 'object' && 'message' in error
    ? String(error.message)
    : fallback;
}
