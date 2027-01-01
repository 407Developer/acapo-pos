'use client';

import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export const ORGANIZATION_CHANGED = 'organization-changed';

type Organization = {
  id: string;
  name: string;
  receipt_footer: string;
  online_payments: boolean;
};

export const loadOrganization = () =>
  supabase
    .from('organizations')
    .select('id,name,receipt_footer,online_payments')
    .maybeSingle<Organization>();

export function useOrganization(viewer: string | boolean = true) {
  const [organization, setOrganization] = useState<Organization | null>();
  useEffect(() => {
    if (!viewer) return;
    let latest = 0;
    async function load() {
      const request = ++latest;
      const { data, error } = await loadOrganization();
      if (request === latest && !error) setOrganization(data);
    }
    load();
    window.addEventListener(ORGANIZATION_CHANGED, load);
    return () => {
      latest++;
      window.removeEventListener(ORGANIZATION_CHANGED, load);
      setOrganization(undefined);
    };
  }, [viewer]);
  return organization;
}

export function organizationChanged() {
  window.dispatchEvent(new Event(ORGANIZATION_CHANGED));
}
