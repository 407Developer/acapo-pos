export function searchFilter(columns: string[], term: string) {
  const pattern = term.replace(/[\\%_]/g, '\\$&').replace(/[\\"]/g, '\\$&');
  return columns.map((column) => `${column}.ilike."%${pattern}%"`).join(',');
}
