'use client';

import { useSyncExternalStore } from 'react';

export const SHOW_NEW_DATA = 'show-new-data';
const SAVED_DATA = 'saved-data';
const UNRENEWED_TOKEN = 'unrenewed-token';
const savedLimit = 300;
const accountReads = [
  '/auth/v1/user',
  '/rest/v1/rpc/app_role',
  '/rest/v1/organizations',
];
const readFunctions = [
  'app_role',
  'get_audit_events',
  'get_report_summary',
  'list_customers',
];

let offline = false;
let pageView = 0;
const shownCopies = new Map<string, string>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

function setOffline(next: boolean) {
  if (offline === next) return;
  offline = next;
  changed();
}

export function forgetShownCopies() {
  pageView += 1;
  shownCopies.clear();
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOffline() {
  return useSyncExternalStore(
    subscribe,
    () => offline,
    () => false,
  );
}

export function useSavedCopyTime() {
  return useSyncExternalStore(
    subscribe,
    () => [...shownCopies.values()].sort()[0] ?? '',
    () => '',
  );
}

const patience = () => (offline ? 2000 : 8000);

function viewer(headers: Headers) {
  try {
    const [, payload] = headers.get('Authorization')!.split('.');
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).sub;
  } catch {}
}

function savedKey(url: string, init: RequestInit) {
  const { origin, pathname } = new URL(url);
  const method = init.method ?? 'GET';
  const isRead = method === 'GET' || method === 'HEAD';
  const [, rpc] = pathname.split('/rest/v1/rpc/');
  const canSave = rpc
    ? isRead || readFunctions.includes(rpc)
    : isRead &&
      (pathname.startsWith('/rest/v1/') || pathname === '/auth/v1/user');
  const headers = new Headers(init.headers);
  const user = canSave && viewer(headers);
  if (!user) return;
  const kind = accountReads.includes(pathname) ? 'account' : 'page';
  const request =
    headers.get('saved-as') ??
    [method, headers.get('Accept'), url, init.body].join(' ');
  return `${origin}/saved/${user}/${kind}?${encodeURIComponent(request)}`;
}

async function save(cache: Cache, key: string, response: Response) {
  const headers = new Headers({ 'saved-at': new Date().toISOString() });
  for (const name of ['content-type', 'content-range']) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  await cache.put(key, new Response(await response.arrayBuffer(), { headers }));
  const keys = (await cache.keys()).filter(({ url }) => url.includes('/page?'));
  await Promise.all(
    keys.slice(0, -savedLimit).map((request) => cache.delete(request)),
  );
}

export async function forgetSavedData() {
  localStorage.removeItem(UNRENEWED_TOKEN);
  if ('caches' in window) await caches.delete(SAVED_DATA);
}

async function request(url: string, init: RequestInit) {
  try {
    const headers = new Headers(init.headers);
    const unrenewed = localStorage.getItem(UNRENEWED_TOKEN);
    if (unrenewed && headers.get('Authorization') === `Bearer ${unrenewed}`)
      throw new Error('The session is not renewed yet');
    const response = await fetch(url, init);
    setOffline(false);
    return response;
  } catch {
    setOffline(true);
    throw Object.assign(new Error('Check your connection and try again.'), {
      name: 'No internet',
    });
  }
}

async function read(key: string, url: string, init: RequestInit) {
  const askedOn = pageView;
  const cache = await caches.open(SAVED_DATA);
  async function savedCopy() {
    const copy = await cache.match(key);
    if (copy && askedOn === pageView && key.includes('/page?')) {
      shownCopies.set(key, copy.headers.get('saved-at')!);
      changed();
    }
    return copy;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Response>((resolve) => {
    timer = setTimeout(async () => {
      const copy = await savedCopy();
      if (!copy) return;
      setOffline(true);
      resolve(copy);
    }, patience());
  });
  const live = request(url, init).then((response) => {
    if (response.ok) save(cache, key, response.clone()).catch(() => {});
    return response;
  });
  try {
    const response = await Promise.race([live, late]);
    if (
      response.ok &&
      askedOn === pageView &&
      !response.headers.has('saved-at') &&
      shownCopies.delete(key)
    )
      changed();
    return response;
  } catch (error) {
    const copy = await savedCopy();
    if (copy) return copy;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function refreshSession(
  url: string,
  init: RequestInit,
  storageKey: string,
) {
  try {
    return await request(url, {
      ...init,
      signal: AbortSignal.timeout(patience()),
    });
  } catch (error) {
    const session = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!session) throw error;
    localStorage.setItem(UNRENEWED_TOKEN, session.access_token);
    const expires_in = 95;
    return Response.json({
      ...session,
      expires_in,
      expires_at: Math.floor(Date.now() / 1000) + expires_in,
    });
  }
}

export const offlineFetch =
  (storageKey: string): typeof fetch =>
  (input, init = {}) => {
    const url = String(input);
    if (typeof window === 'undefined' || !('caches' in window))
      return fetch(input, init);
    if (url.includes('/auth/v1/token?grant_type=refresh_token'))
      return refreshSession(url, init, storageKey);
    const key = savedKey(url, init);
    const headers = new Headers(init.headers);
    headers.delete('saved-as');
    const sent = { ...init, headers };
    return key ? read(key, url, sent) : request(url, sent);
  };
