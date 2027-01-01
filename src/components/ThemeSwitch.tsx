'use client';

import { useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';
import { isDark, onThemeChange, saveTheme } from '@/lib/theme';

export default function ThemeSwitch() {
  const dark = useSyncExternalStore(onThemeChange, isDark, () => false);
  const Icon = dark ? Sun : Moon;

  return (
    <button
      type="button"
      onClick={() => saveTheme(dark ? 'light' : 'dark')}
      className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-gray-600 hover:bg-gray-100 w-full"
    >
      <Icon className="w-5 h-5" />
      {dark ? 'Light mode' : 'Dark mode'}
    </button>
  );
}
