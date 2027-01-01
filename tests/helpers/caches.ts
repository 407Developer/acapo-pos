export function memoryCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        put: async (key: string, value: Response) => void store.set(key, value),
        match: async (key: string) => store.get(key)?.clone(),
        keys: async () => [...store.keys()].map((url) => ({ url })),
        delete: async (key: string | { url: string }) =>
          store.delete(typeof key === 'string' ? key : key.url),
      };
    },
    delete: async (name: string) => stores.delete(name),
  };
}
