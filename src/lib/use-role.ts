'use client';

import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export function useRole(signedIn = true) {
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    async function load() {
      const { data } = await supabase.rpc('app_role');
      if (active) setRole(data);
    }
    load();
    return () => {
      active = false;
      setRole(null);
    };
  }, [signedIn]);
  return { role, isManager: role === 'admin' || role === 'manager' };
}
