// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import ThemeSwitch from '@/components/ThemeSwitch';
import { themeScript } from '@/lib/theme';

const theme = () => document.documentElement.dataset.theme;
const openApp = (phonePrefersDark: boolean) => {
  const phone = Object.assign(new EventTarget(), { matches: phonePrefersDark });
  vi.stubGlobal('matchMedia', () => phone);
  delete document.documentElement.dataset.theme;
  window.eval(themeScript);
  return (dark: boolean) => {
    phone.matches = dark;
    phone.dispatchEvent(new Event('change'));
  };
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('follows the phone setting until a choice is made', () => {
  openApp(true);
  expect(theme()).toBe('dark');
  openApp(false);
  expect(theme()).toBe('light');
});

it('follows a phone change while open, but not after a choice', () => {
  const changePhone = openApp(false);
  changePhone(true);
  expect(theme()).toBe('dark');
  render(<ThemeSwitch />);
  fireEvent.click(screen.getByRole('button', { name: 'Light mode' }));
  changePhone(false);
  changePhone(true);
  expect(theme()).toBe('light');
});

it('switches the look and remembers the choice the next time the app opens', async () => {
  openApp(false);
  render(<ThemeSwitch />);
  fireEvent.click(screen.getByRole('button', { name: 'Dark mode' }));
  expect(theme()).toBe('dark');
  expect(
    await screen.findByRole('button', { name: 'Light mode' }),
  ).toBeInTheDocument();
  openApp(false);
  expect(theme()).toBe('dark');
});
