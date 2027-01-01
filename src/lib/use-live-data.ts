import { useCallback, useEffect, useRef, useState } from 'react';

export function useLiveData<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const latest = useRef(0);
  const loading = useRef(false);

  const refresh = useCallback(async () => {
    const request = ++latest.current;
    loading.current = true;
    try {
      const next = await load();
      if (request !== latest.current) return;
      setData(next);
      setError('');
    } catch (cause) {
      if (request !== latest.current) return;
      setError(
        cause && typeof cause === 'object' && 'message' in cause
          ? String(cause.message)
          : 'Could not load this page',
      );
    } finally {
      if (request === latest.current) loading.current = false;
    }
  }, [load]);

  useEffect(() => {
    const update = () => {
      if (!loading.current && document.visibilityState === 'visible')
        void refresh();
    };
    void Promise.resolve().then(refresh);
    const interval = setInterval(update, 10000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
    };
  }, [refresh]);

  return { data, error, refresh };
}
