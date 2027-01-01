'use client';

import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export function useRole(viewer: string | boolean = true) {
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    if (!viewer) return;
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
  }, [viewer]);
  return { role, isManager: role === 'admin' || role === 'manager' };
}
