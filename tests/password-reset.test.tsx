// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
const mocks = vi.hoisted(() => ({
  reset: vi.fn(),
  getSession: vi.fn(),
  update: vi.fn(),
  signOut: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: mocks.reset,
      getSession: mocks.getSession,
      updateUser: mocks.update,
      signOut: mocks.signOut,
    },
  },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));
import ForgotPasswordPage from '@/app/forgot-password/page';
import ResetPasswordPage from '@/app/reset-password/page';
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.reset.mockResolvedValue({ error: null });
  mocks.getSession.mockResolvedValue({
    data: { session: { access_token: 'fixture' } },
  });
  mocks.update.mockResolvedValue({ error: null });
  mocks.signOut.mockResolvedValue({ error: null });
});
it('sends recovery mail with the reset-page redirect', async () => {
  render(<ForgotPasswordPage />);
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'owner@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
  await waitFor(() =>
    expect(mocks.reset).toHaveBeenCalledWith('owner@example.com', {
      redirectTo: `${window.location.origin}/reset-password`,
    }),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'If an account exists',
  );
});
it('shows recovery guidance for expired sessions', async () => {
  mocks.getSession.mockResolvedValue({ data: { session: null } });
  render(<ResetPasswordPage />);
  expect(
    await screen.findByText(/This reset link has expired/),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Update password' }),
  ).not.toBeInTheDocument();
});
it('rejects mismatched passwords', async () => {
  render(<ResetPasswordPage />);
  await screen.findByLabelText('New password');
  fireEvent.change(screen.getByLabelText('New password'), {
    target: { value: 'new-password-123' },
  });
  fireEvent.change(screen.getByLabelText('Confirm password'), {
    target: { value: 'different-password-123' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'same password twice',
  );
  expect(mocks.update).not.toHaveBeenCalled();
});
it('updates the password, clears the recovery session, and returns to sign in', async () => {
  render(<ResetPasswordPage />);
  await screen.findByLabelText('New password');
  for (const label of ['New password', 'Confirm password'])
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: 'new-password-123' },
    });
  fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
  await waitFor(() =>
    expect(mocks.replace).toHaveBeenCalledWith('/login?password=updated'),
  );
  expect(mocks.update).toHaveBeenCalledWith({ password: 'new-password-123' });
  expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
});
