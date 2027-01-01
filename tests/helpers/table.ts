type Row = Record<string, unknown>;

export function table(rows: Row[]) {
  let result = [...rows];
  const query = {
    select: () => query,
    throwOnError: () => query,
    eq: (column: string, value: unknown) => {
      result = result.filter((row) => row[column] === value);
      return query;
    },
    in: (column: string, values: unknown[]) => {
      result = result.filter((row) => values.includes(row[column]));
      return query;
    },
    gte: (column: string, value: string) => {
      result = result.filter((row) => String(row[column]) >= value);
      return query;
    },
    order: (column: string, options?: { ascending: boolean }) => {
      const direction = options?.ascending === false ? -1 : 1;
      result.sort(
        (a, b) =>
          direction * String(a[column]).localeCompare(String(b[column])),
      );
      return query;
    },
    setHeader: () => query,
    limit: (count: number) => {
      result = result.slice(0, count);
      return query;
    },
    maybeSingle: async () => ({ data: result[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => void) =>
      resolve({ data: result, error: null }),
  };
  return query;
}
