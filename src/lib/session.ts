import type { SupabaseClient } from '@supabase/supabase-js';

type AuthClient = Pick<
  SupabaseClient['auth'],
  'getSession' | 'getUser' | 'refreshSession' | 'signOut'
>;

function isInvalidSession(error: { status?: number; name?: string }) {
  return (
    error.status === 401 ||
    error.status === 403 ||
    error.name === 'AuthSessionMissingError' ||
    error.name === 'AuthInvalidTokenResponseError'
  );
}

// A cached session can contain a token that has expired, been revoked, or was
// signed with a retired key. Verify it before rendering pages that fetch data.
export async function verifyBrowserSession(auth: AuthClient): Promise<boolean> {
  const {
    data: { session },
    error: sessionError,
  } = await auth.getSession();
  if (sessionError) {
    if (!isInvalidSession(sessionError) && sessionError.status !== 400)
      throw sessionError;
    await auth.signOut({ scope: 'local' });
    return false;
  }
  if (!session) return false;

  const {
    data: { user },
    error,
  } = await auth.getUser();
  if (!error && user) return true;
  if (error && !isInvalidSession(error)) throw error;

  const refreshed = await auth.refreshSession();
  if (refreshed.error) {
    if (
      (refreshed.error.status && refreshed.error.status >= 500) ||
      refreshed.error.name === 'AuthRetryableFetchError'
    )
      throw refreshed.error;
  } else if (refreshed.data.session) {
    const verified = await auth.getUser();
    if (!verified.error && verified.data.user) return true;
    if (verified.error && !isInvalidSession(verified.error))
      throw verified.error;
  }

  // Only this browser's session is removed; other devices stay signed in.
  await auth.signOut({ scope: 'local' });
  return false;
}
