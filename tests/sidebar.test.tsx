// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { table } from './helpers/table';
const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  router: { replace: vi.fn() },
  unsubscribe: vi.fn(),
  onAuthStateChange: vi.fn(),
  rpc: vi.fn(),
  signOut: vi.fn(),
  forgetSavedData: vi.fn(),
  organizations: [] as Record<string, unknown>[],
  products: [] as Record<string, unknown>[],
  savedAt: '',
  pathname: '/',
}));
vi.mock('@/lib/session', () => ({ verifyBrowserSession: mocks.verify }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: mocks.onAuthStateChange,
      signOut: mocks.signOut,
    },
    rpc: mocks.rpc,
    from: (name: string) =>
      table(name === 'products' ? mocks.products : mocks.organizations),
  },
}));
vi.mock('@/lib/offline', async (original) => ({
  ...(await original<object>()),
  useOffline: () => false,
  useSavedCopyTime: () => mocks.savedAt,
  forgetShownCopies: () => {},
  forgetSavedData: mocks.forgetSavedData,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => mocks.router,
}));
import PosPage from '@/app/pos/page';
import Sidebar from '@/components/Sidebar';
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.pathname = '/';
  mocks.savedAt = '';
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.organizations = [{ id: 'org1', name: 'Ada Stores' }];
  mocks.rpc.mockResolvedValue({ data: 'cashier', error: null });
  mocks.onAuthStateChange.mockReturnValue({
    data: { subscription: { unsubscribe: mocks.unsubscribe } },
  });
});
it('keeps financial pages unmounted until the session has been verified', async () => {
  let resolve: (valid: boolean) => void = () => {};
  mocks.verify.mockReturnValue(
    new Promise<boolean>((r) => {
      resolve = r;
    }),
  );
  render(
    <Sidebar>
      <div>Financial dashboard</div>
    </Sidebar>,
  );
  expect(screen.getByRole('status')).toHaveAccessibleName('Loading page');
  expect(screen.queryByText('Financial dashboard')).not.toBeInTheDocument();
  resolve(false);
  await waitFor(() =>
    expect(mocks.router.replace).toHaveBeenCalledWith('/login'),
  );
  expect(screen.queryByText('Financial dashboard')).not.toBeInTheDocument();
});
it('renders pages after a verified login', async () => {
  mocks.verify.mockResolvedValue(true);
  render(
    <Sidebar>
      <div>Financial dashboard</div>
    </Sidebar>,
  );
  expect(await screen.findByText('Financial dashboard')).toBeInTheDocument();
});
it('shows a connection retry without exposing pages during an auth outage', async () => {
  mocks.verify.mockRejectedValue(new Error('Offline'));
  render(
    <Sidebar>
      <div>Financial dashboard</div>
    </Sidebar>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not verify your session',
  );
  expect(
    screen.getByRole('button', { name: 'Retry connection' }),
  ).toBeInTheDocument();
  expect(screen.queryByText('Financial dashboard')).not.toBeInTheDocument();
  expect(mocks.router.replace).not.toHaveBeenCalled();
});
it('shows the audit trail link to managers and not to cashiers', async () => {
  mocks.verify.mockResolvedValue(true);
  const page = (
    <Sidebar>
      <div>Financial dashboard</div>
    </Sidebar>
  );
  render(page);
  expect(
    await screen.findByRole('link', { name: 'Reports' }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Audit Trail' })).toBeNull();
  cleanup();
  mocks.rpc.mockResolvedValue({ data: 'manager', error: null });
  render(page);
  expect(
    await screen.findByRole('link', { name: 'Audit Trail' }),
  ).toBeInTheDocument();
});
it('starts over when another account signs in from a second tab', async () => {
  mocks.verify.mockResolvedValue(true);
  mocks.rpc.mockResolvedValue({ data: 'manager', error: null });
  const opened = vi.fn();
  function Page() {
    React.useEffect(() => opened(), []);
    return <div>Financial dashboard</div>;
  }
  render(
    <Sidebar>
      <Page />
    </Sidebar>,
  );
  const signIn = (id: string) =>
    act(async () =>
      mocks.onAuthStateChange.mock.calls[0][0]('SIGNED_IN', { user: { id } }),
    );
  await signIn('u1');
  expect(
    await screen.findByRole('link', { name: 'Audit Trail' }),
  ).toBeInTheDocument();
  expect(screen.getAllByText('Ada Stores').length).toBeGreaterThan(0);
  opened.mockClear();

  await signIn('u1');
  expect(opened).not.toHaveBeenCalled();

  mocks.organizations = [{ id: 'org2', name: 'Bola Foods' }];
  mocks.rpc.mockResolvedValue({ data: 'cashier', error: null });
  await signIn('u2');
  expect(opened).toHaveBeenCalledOnce();
  expect(screen.getAllByText('Bola Foods').length).toBeGreaterThan(0);
  expect(screen.queryByText('Ada Stores')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Audit Trail' })).toBeNull();
});
it('tells somebody whose access is off why they see no pages', async () => {
  mocks.verify.mockResolvedValue(true);
  mocks.organizations = [];
  render(
    <Sidebar>
      <div>Financial dashboard</div>
    </Sidebar>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Your account is not active in any organization',
  );
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  expect(screen.queryByText('Financial dashboard')).not.toBeInTheDocument();
});
it('asks before sign-out while sales wait on the device, keeps them, and clears the saved data', async () => {
  mocks.verify.mockResolvedValue(true);
  const waiting = JSON.stringify({
    key: 's1',
    userId: 'u1',
    customer: 'Ada',
    items: [],
    soldAt: '2026-12-31T09:00:00.000Z',
    refused: 'No stock',
  });
  localStorage.setItem('waiting-sale:s1', waiting);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(
    <Sidebar>
      <div>Financial dashboard</div>
    </Sidebar>,
  );
  await screen.findByText('Financial dashboard');
  const authChange = mocks.onAuthStateChange.mock.calls[0][0];
  await act(async () => authChange('SIGNED_IN', { user: { id: 'u1' } }));
  const signOut = () =>
    act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Sign Out' })),
    );
  await signOut();
  expect(mocks.signOut).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await signOut();
  expect(mocks.signOut).toHaveBeenCalledOnce();
  await act(async () => authChange('SIGNED_OUT', null));
  expect(mocks.forgetSavedData).toHaveBeenCalledOnce();
  expect(localStorage.getItem('waiting-sale:s1')).toBe(waiting);
});
it('clears the saved data when a new password signs the user out', async () => {
  mocks.pathname = '/reset-password';
  render(
    <Sidebar>
      <div>Choose a new password</div>
    </Sidebar>,
  );
  await act(async () =>
    mocks.onAuthStateChange.mock.calls[0]?.[0]('SIGNED_OUT', null),
  );
  expect(mocks.forgetSavedData).toHaveBeenCalledOnce();
  expect(mocks.router.replace).not.toHaveBeenCalled();
});
it('keeps the cart and the customer when the checkout shows new data', async () => {
  mocks.pathname = '/pos';
  mocks.savedAt = '2026-12-31T09:00:00.000Z';
  mocks.verify.mockResolvedValue(true);
  const rice = { id: 'rice', name: 'Rice', sell_price: 100, stock_quantity: 9 };
  mocks.products = [rice];
  render(
    <Sidebar>
      <PosPage />
    </Sidebar>,
  );
  fireEvent.change(await screen.findByLabelText('Customer name'), {
    target: { value: 'Bola' },
  });
  fireEvent.change(screen.getByLabelText('Product'), {
    target: { value: 'rice' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(screen.getByText('1 × ₦100')).toBeInTheDocument();

  mocks.products = [{ ...rice, sell_price: 120 }];
  fireEvent.click(screen.getByRole('button', { name: 'Show new data' }));
  expect(await screen.findByText('1 × ₦120')).toBeInTheDocument();
  expect(screen.getByLabelText('Customer name')).toHaveValue('Bola');
});
