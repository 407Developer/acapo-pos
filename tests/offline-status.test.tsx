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
import HistoryPage from '@/app/history/page';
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
        ? [
            {
              id: sale,
              customer_name: sale,
              amount_received: 1,
              transaction_items: [],
            },
          ]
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

it('still says that a page shows saved data when an answer arrives for a page that was left', async () => {
  server.mockImplementation(async () => Response.json([{ revenue: '100' }]));
  await readReport();
  await settle();

  let answer: (response: Response) => void = () => {};
  server.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const left = readReport();
  await settle();
  act(forgetShownCopies);
  server.mockRejectedValue(new TypeError('Failed to fetch'));
  render(<Shop />);
  await settle();
  expect(screen.getByRole('status')).toHaveTextContent(/data saved on/);

  await act(async () => {
    answer(Response.json([{ revenue: '250' }]));
    await left;
  });
  expect(screen.getByText('Revenue 100')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(/data saved on/);
});

it.each([
  ['dashboard', DashboardPage],
  ['history', HistoryPage],
])(
  'shows the items of the newest sale on the %s when the internet stops right after it loads',
  async (_name, Page) => {
    const sale = (product_name: string) => ({
      id: product_name,
      customer_name: 'Ada',
      amount_received: 1,
      created_at: '2027-01-01T10:00:00Z',
      transaction_items: [
        {
          transaction_id: product_name,
          product_name,
          quantity: 2,
          unit_price: 1,
        },
      ],
    });
    const online =
      (product: string): typeof fetch =>
      async (input) => {
        const url = String(input);
        if (url.includes('/rpc/')) return Response.json({ revenue: 0 });
        if (url.includes('/transaction_items'))
          return Response.json(sale(product).transaction_items);
        return Response.json(
          url.includes('/transactions') ? [sale(product)] : [],
        );
      };
    server.mockImplementation(online('Rice'));
    render(<Page />);
    await screen.findByText(/Rice/);
    await settle();
    cleanup();

    server.mockImplementation(async (input, init) => {
      if (String(input).includes('/transaction_items'))
        throw new TypeError('Failed to fetch');
      return online('Oil')(input, init);
    });
    render(<Page />);
    await settle();
    cleanup();

    server.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<Page />);
    expect(await screen.findByText(/Oil/)).toBeInTheDocument();
  },
);
