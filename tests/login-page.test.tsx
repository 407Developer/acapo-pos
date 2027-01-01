// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ signIn: vi.fn(), fetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { signInWithPassword: mocks.signIn } },
}));
import LoginPage from '@/app/login/page';

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetch.mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', mocks.fetch);
});

function signIn() {
  render(<LoginPage />);
  fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
    target: { value: 'ada@shop.ng' },
  });
  fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
    target: { value: 'secret-guess' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
}

it('asks the server to check and record a wrong password', async () => {
  mocks.signIn.mockResolvedValue({
    error: {
      code: 'invalid_credentials',
      message: 'Invalid login credentials',
    },
  });
  signIn();
  expect(
    await screen.findByText('Invalid login credentials'),
  ).toBeInTheDocument();
  expect(mocks.fetch).toHaveBeenCalledWith('/api/login-failed', {
    method: 'POST',
    body: JSON.stringify({ email: 'ada@shop.ng', password: 'secret-guess' }),
  });
});

it('does not report other sign-in problems', async () => {
  mocks.signIn.mockResolvedValue({
    error: { code: 'over_request_rate_limit', message: 'Try again later' },
  });
  signIn();
  expect(await screen.findByText('Try again later')).toBeInTheDocument();
  expect(mocks.fetch).not.toHaveBeenCalled();
});
