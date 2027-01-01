'use client';

import { useEffect, useState } from 'react';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isDark, onThemeChange } from '@/lib/theme';

const releases =
  'https://api.github.com/repos/407Developer/acapo-pos/releases/latest';

export default function PhoneApp() {
  const [update, setUpdate] = useState('');

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const matchTheme = () =>
      SystemBars.setStyle({
        style: isDark() ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
      });
    void matchTheme();
    fetch(releases)
      .then((response) => response.json())
      .then((release) => {
        if (
          release.html_url &&
          release.tag_name !== `v${process.env.NEXT_PUBLIC_APP_VERSION}`
        )
          setUpdate(release.html_url);
      })
      .catch(() => {});
    return onThemeChange(matchTheme);
  }, []);

  if (!update) return null;
  return (
    <p className="fixed inset-x-4 bottom-20 z-50 rounded-lg bg-primary p-3 text-sm text-white shadow-md">
      A new version of this app is ready.{' '}
      <a href={update} className="font-semibold underline">
        Download it
      </a>
    </p>
  );
}
