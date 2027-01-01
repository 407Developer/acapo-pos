// @vitest-environment jsdom
import React, { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { memoryCaches } from './helpers/caches';
vi.mock('@/lib/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const { offlineFetch } = await import('@/lib/offline');
  return {
    supabase: createClient('https://db.test', `h.${btoa('{"sub":"ada"}')}.s`, {
      global: { fetch: offlineFetch('session') },
    }),
  };
});
import DashboardPage from '@/app/page';
import OfflineStatus from '@/components/OfflineStatus';
import { forgetShownCopies } from '@/lib/offline';
import { supabase } from '@/lib/supabase';

const server = vi.fn<typeof fetch>();
const readReport = async () => (await supabase.from('report').select()).data;
const settle = () =>
  act(async () => void (await new Promise((resolve) => setTimeout(resolve))));

beforeEach(() => {
  vi.stubGlobal('caches', memoryCaches());
  vi.stubGlobal('fetch', server);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Report() {
  const [revenue, setRevenue] = useState('');
  useEffect(() => {
    void readReport().then((rows) => setRevenue(rows?.[0].revenue ?? ''));
  }, []);
  return <p>Revenue {revenue}</p>;
}
function Shop() {
  const [refresh, setRefresh] = useState(0);
  return (
    <>
      <OfflineStatus
        userId="ada"
        onRefresh={() => {
          forgetShownCopies();
          setRefresh((count) => count + 1);
        }}
      />
      <Report key={refresh} />
    </>
  );
}

it('says that the page shows saved data until the page has new data', async () => {
  server.mockImplementation(async () => Response.json([{ revenue: '100' }]));
  render(<Shop />);
  await settle();
  expect(screen.queryByRole('status')).toBeNull();
  cleanup();

  server.mockRejectedValue(new TypeError('Failed to fetch'));
  render(<Shop />);
  await settle();
  expect(screen.getByText('Revenue 100')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    /No internet\. You see data saved on \d+ \w+ \d{4}/,
  );

  server.mockImplementation(async () =>
    Response.json({ message: 'Down' }, { status: 503 }),
  );
  await act(async () => void (await readReport()));
  expect(screen.getByRole('status')).toHaveTextContent(
    /you still see data saved on/,
  );

  server.mockImplementation(async () => Response.json([{ revenue: '250' }]));
  fireEvent(window, new Event('online'));
  await settle();
  expect(screen.getByText('Revenue 100')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    /The internet is back, but you still see data saved on/,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Show new data' }));
  await settle();
  expect(screen.getByText('Revenue 250')).toBeInTheDocument();
  expect(screen.queryByRole('status')).toBeNull();
});

it('stops saying that the dashboard is old once it shows a sale made since', async () => {
  let sale = 'first';
  const online: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/rpc/')) return Response.json({ revenue: 0 });
    return Response.json(
      url.includes('/transactions')
        ? [{ id: sale, customer_name: sale, amount_received: 1 }]
        : [],
    );
  };
  const dashboard = (
    <>
      <OfflineStatus userId="ada" onRefresh={() => {}} />
      <DashboardPage />
    </>
  );
  server.mockImplementation(online);
  render(dashboard);
  await screen.findAllByText(/first/);
  cleanup();

  server.mockRejectedValue(new TypeError('Failed to fetch'));
  render(dashboard);
  await screen.findAllByText(/first/);
  expect(screen.getByRole('status')).toHaveTextContent(/data saved on/);

  sale = 'second';
  server.mockImplementation(online);
  fireEvent(document, new Event('visibilitychange'));
  await screen.findAllByText(/second/);
  expect(screen.queryByRole('status')).toBeNull();
});

it('does not warn about saved data that arrives after its page was left', async () => {
  server.mockImplementation(async () => Response.json([{ revenue: '100' }]));
  await readReport();
  await settle();

  let fail: (reason: Error) => void = () => {};
  server.mockReturnValue(new Promise((_, reject) => (fail = reject)));
  render(<Shop />);
  await settle();
  act(forgetShownCopies);
  fail(new TypeError('Failed to fetch'));
  await settle();
  expect(screen.getByRole('status')).toHaveTextContent('No internet.');
  expect(screen.getByRole('status')).not.toHaveTextContent('data saved on');
});
