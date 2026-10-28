import {
  AuthApiError,
  AuthRetryableFetchError,
  type Session,
} from '@supabase/supabase-js';
import { beforeEach, expect, it, vi } from 'vitest';
import { verifyBrowserSession } from '@/lib/session';
const session = {
  access_token: 'cached-token',
  refresh_token: 'refresh-token',
} as Session;
const auth = {
  getSession: vi.fn(),
  getUser: vi.fn(),
  refreshSession: vi.fn(),
  signOut: vi.fn(),
};
beforeEach(() => {
  vi.resetAllMocks();
  auth.getSession.mockResolvedValue({ data: { session }, error: null });
  auth.getUser.mockResolvedValue({
    data: { user: { id: 'user' } },
    error: null,
  });
  auth.signOut.mockResolvedValue({ error: null });
});
it('returns signed out without fetching data when there is no stored session', async () => {
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  expect(await verifyBrowserSession(auth)).toBe(false);
  expect(auth.getUser).not.toHaveBeenCalled();
});
it('verifies cached access tokens with Supabase before accepting a session', async () => {
  expect(await verifyBrowserSession(auth)).toBe(true);
  expect(auth.getUser).toHaveBeenCalledOnce();
  expect(auth.refreshSession).not.toHaveBeenCalled();
});
it('refreshes an invalid access token and verifies the replacement', async () => {
  auth.getUser.mockResolvedValueOnce({
    data: { user: null },
    error: new AuthApiError(
      'No suitable key or wrong key type',
      401,
      'bad_jwt',
    ),
  });
  auth.refreshSession.mockResolvedValue({ data: { session }, error: null });
  expect(await verifyBrowserSession(auth)).toBe(true);
  expect(auth.refreshSession).toHaveBeenCalledOnce();
  expect(auth.getUser).toHaveBeenCalledTimes(2);
  expect(auth.signOut).not.toHaveBeenCalled();
});
it('clears an invalid cached test/login session locally instead of accepting it', async () => {
  auth.getUser.mockResolvedValue({
    data: { user: null },
    error: new AuthApiError(
      'No suitable key or wrong key type',
      401,
      'bad_jwt',
    ),
  });
  auth.refreshSession.mockResolvedValue({
    data: { session: null },
    error: new AuthApiError(
      'Invalid Refresh Token',
      400,
      'refresh_token_not_found',
    ),
  });
  expect(await verifyBrowserSession(auth)).toBe(false);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
});
it('clears an expired session when automatic token refresh is rejected', async () => {
  auth.getSession.mockResolvedValue({
    data: { session: null },
    error: new AuthApiError(
      'Refresh Token Not Found',
      400,
      'refresh_token_not_found',
    ),
  });
  expect(await verifyBrowserSession(auth)).toBe(false);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
});
it('preserves the login during a temporary verification outage', async () => {
  const outage = new AuthRetryableFetchError('Connection failed', 503);
  auth.getUser.mockResolvedValue({ data: { user: null }, error: outage });
  await expect(verifyBrowserSession(auth)).rejects.toBe(outage);
  expect(auth.signOut).not.toHaveBeenCalled();
  expect(auth.refreshSession).not.toHaveBeenCalled();
});
it('preserves the login during a temporary refresh outage', async () => {
  auth.getUser.mockResolvedValue({
    data: { user: null },
    error: new AuthApiError('JWT expired', 401, 'bad_jwt'),
  });
  const outage = new AuthRetryableFetchError('Connection failed', 503);
  auth.refreshSession.mockResolvedValue({
    data: { session: null },
    error: outage,
  });
  await expect(verifyBrowserSession(auth)).rejects.toBe(outage);
  expect(auth.signOut).not.toHaveBeenCalled();
});
it('rejects a refreshed session whose access token is still invalid', async () => {
  auth.getUser.mockResolvedValue({
    data: { user: null },
    error: new AuthApiError('Invalid token', 401, 'bad_jwt'),
  });
  auth.refreshSession.mockResolvedValue({ data: { session }, error: null });
  expect(await verifyBrowserSession(auth)).toBe(false);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
});
