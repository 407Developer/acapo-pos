// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { table } from './helpers/table';
const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  router: { replace: vi.fn() },
  unsubscribe: vi.fn(),
  onAuthStateChange: vi.fn(),
  rpc: vi.fn(),
  organizations: [] as Record<string, unknown>[],
}));
vi.mock('@/lib/session', () => ({ verifyBrowserSession: mocks.verify }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { onAuthStateChange: mocks.onAuthStateChange },
    rpc: mocks.rpc,
    from: () => table(mocks.organizations),
  },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => mocks.router,
}));
import Sidebar from '@/components/Sidebar';
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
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
