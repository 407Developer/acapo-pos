import { createClient } from '@supabase/supabase-js';
import { offlineFetch } from './offline';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const storageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { storageKey },
  global: { fetch: offlineFetch(storageKey) },
});

export const signedInUser = (): string | undefined =>
  JSON.parse(localStorage.getItem(storageKey) ?? 'null')?.user.id;
