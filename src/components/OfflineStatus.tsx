import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/Loading';
import { formatDateTime, formatNaira } from '@/lib/format';
import { forgetShownCopies, useOffline, useSavedCopyTime } from '@/lib/offline';
import {
  removeSale,
  saleTotal,
  sendWaitingSales,
  trySaleAgain,
  useWaitingSales,
} from '@/lib/offline-sales';
import { supabase } from '@/lib/supabase';

const retryEvery = 15000;

export default function OfflineStatus({
  userId,
  onRefresh,
}: {
  userId: string;
  onRefresh: () => void;
}) {
  const offline = useOffline();
  const savedAt = useSavedCopyTime();
  const pathname = usePathname();
  const sales = useWaitingSales().filter((sale) => sale.userId === userId);
  const refused = sales.filter((sale) => sale.refused);
  const waiting = sales.length - refused.length;

  useEffect(() => forgetShownCopies, [pathname]);

  useEffect(() => {
    if (!offline && !waiting) return;
    const connect = () => {
      if (waiting) void sendWaitingSales(userId);
      else void supabase.rpc('app_role').then();
    };
    if (!offline) connect();
    const interval = setInterval(connect, retryEvery);
    window.addEventListener('online', connect);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', connect);
    };
  }, [offline, userId, waiting]);

  return (
    <div className="px-4 sm:px-6 space-y-3 [&>*:first-child]:mt-4">
      {(offline || savedAt || waiting > 0) && (
        <div
          role="status"
          className="p-3 rounded-lg text-sm bg-yellow-100 text-yellow-800"
        >
          {offline && 'No internet. '}
          {savedAt &&
            `${offline ? 'You see' : 'The internet is back, but you still see'} data saved on ${formatDateTime(savedAt)}. `}
          {waiting > 0 &&
            `${waiting} ${waiting === 1 ? 'sale is' : 'sales are'} saved on this device and will be sent when the internet returns.`}
          {savedAt && !offline && (
            <Button
              className="mt-2 block min-h-11 rounded-lg border border-yellow-800 px-3 font-medium"
              onClick={onRefresh}
            >
              Show new data
            </Button>
          )}
        </div>
      )}
      {refused.map((sale) => (
        <div
          key={sale.key}
          role="alert"
          className="p-3 rounded-lg text-sm bg-red-50 text-red-700"
        >
          <p className="break-words">
            The sale of {formatNaira(saleTotal(sale.items))} to {sale.customer}{' '}
            was not recorded. {sale.refused}
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              className="min-h-11 rounded-lg border border-red-200 px-3 font-medium"
              onClick={() => void trySaleAgain(sale)}
            >
              Try again
            </Button>
            <Button
              className="min-h-11 rounded-lg border border-red-200 px-3 font-medium"
              onClick={() => {
                if (
                  confirm(
                    `Remove the sale to ${sale.customer}? It will not be in your records.`,
                  )
                )
                  removeSale(sale.key);
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
