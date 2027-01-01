'use client';

import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { ORGANIZATION_CHANGED } from './use-organization';

export function useRole(viewer: string | boolean = true) {
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    if (!viewer) return;
    let active = true;
    async function load() {
      const { data, error } = await supabase.rpc('app_role');
      if (active && !error) setRole(data);
    }
    load();
    window.addEventListener(ORGANIZATION_CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(ORGANIZATION_CHANGED, load);
      setRole(null);
    };
  }, [viewer]);
  return { role, isManager: role === 'admin' || role === 'manager' };
}
