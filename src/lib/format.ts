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
  return `₦${naira.format(Number(amount))}`.replace('₦-', '-₦');
}

export function formatDay(date: string) {
  return day.format(new Date(date));
}

export function formatDateTime(timestamp: string) {
  return dateTime.format(new Date(timestamp));
}

export function lagosToday(addDays = 0) {
  return lagosDate.format(Date.now() + addDays * 86_400_000);
}

export function lagosDayStart(date: string, addDays = 0) {
  const start = new Date(`${date}T00:00:00+01:00`);
  start.setUTCDate(start.getUTCDate() + addDays);
  return start.toISOString();
}

export function errorText(error: unknown, fallback: string) {
  return error && typeof error === 'object' && 'message' in error
    ? String(error.message)
    : fallback;
}
