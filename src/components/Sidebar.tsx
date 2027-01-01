'use client';

import { Fragment, useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { verifyBrowserSession } from '@/lib/session';
import {
  forgetSavedData,
  forgetShownCopies,
  SHOW_NEW_DATA,
} from '@/lib/offline';
import { useWaitingSales } from '@/lib/offline-sales';
import { useOrganization } from '@/lib/use-organization';
import { useRole } from '@/lib/use-role';
import { twMerge } from 'tailwind-merge';
import { Button, PageSkeleton } from '@/components/Loading';
import OfflineStatus from '@/components/OfflineStatus';
import ThemeSwitch from '@/components/ThemeSwitch';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  PackagePlus,
  Store,
  History,
  AlertCircle,
  HandCoins,
  CheckCircle,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  Undo2,
  ClipboardList,
  Users,
} from 'lucide-react';

const navItems = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/pos', label: 'POS Checkout', icon: ShoppingCart },
  { href: '/inventory', label: 'Inventory', icon: Package },
  { href: '/restock', label: 'Restock', icon: PackagePlus },
  { href: '/vendors', label: 'Vendors', icon: Store },
  { href: '/history', label: 'History', icon: History },
  { href: '/credit', label: 'Credit Sales', icon: HandCoins },
  { href: '/customers', label: 'Customers', icon: Users },
  { href: '/expenses', label: 'Expenses', icon: AlertCircle },
  { href: '/approvals', label: 'Approvals', icon: CheckCircle },
  { href: '/reports', label: 'Reports', icon: BarChart3 },
  { href: '/returns', label: 'Returns & Adjustments', icon: Undo2 },
  { href: '/audit', label: 'Audit Trail', icon: ClipboardList },
  { href: '/settings', label: 'Settings', icon: Settings },
];

const publicPaths = [
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/payment-complete',
];

export default function Sidebar({ children }: { children: React.ReactNode }) {
  const pathname = usePathname().replace(/(.)\/$/, '$1');
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [checking, setChecking] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [userId, setUserId] = useState('');
  const [authError, setAuthError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const viewer = authed && (userId || true);
  const { isManager } = useRole(viewer);
  const organization = useOrganization(viewer);
  const waitingSales = useWaitingSales();
  const pages = navItems.filter((item) => item.href !== '/audit' || isManager);

  const isPublic = publicPaths.some((p) => pathname.startsWith(p));

  useEffect(() => {
    if (!mobileOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [mobileOpen]);

  useEffect(() => {
    let active = true;

    async function check() {
      try {
        const valid = await verifyBrowserSession(supabase.auth);
        if (!active) return;
        setAuthed(valid);
        setAuthError('');
        if (!valid) router.replace('/login');
      } catch {
        if (active)
          setAuthError(
            'Could not verify your session. Check your connection and try again.',
          );
      } finally {
        if (active) setChecking(false);
      }
    }

    if (!isPublic) check();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (session) setUserId(session.user.id);
      else {
        void forgetSavedData();
        setAuthed(false);
        if (!isPublic) router.replace('/login');
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [isPublic, router]);

  function showNewData() {
    if (pathname === '/pos') {
      window.dispatchEvent(new Event(SHOW_NEW_DATA));
      return;
    }
    forgetShownCopies();
    setRefresh((count) => count + 1);
  }

  async function handleLogout() {
    const waiting = waitingSales.filter((sale) => sale.userId === userId);
    if (
      waiting.length &&
      !confirm(
        'Some sales on this device are not recorded yet. They stay here until you sign in again. Sign out?',
      )
    )
      return;
    setLoggingOut(true);
    const { error } = await supabase.auth.signOut();
    setLoggingOut(false);
    if (error)
      alert('Could not sign out. Check your connection and try again.');
    else router.replace('/login');
  }

  if (isPublic) {
    return <>{children}</>;
  }

  if (checking) {
    return <PageSkeleton />;
  }

  if (authError) {
    return (
      <div className="p-6">
        <p role="alert" className="mb-4">
          {authError}
        </p>
        <Button
          className="border rounded-lg px-4 py-3"
          onClick={() => window.location.reload()}
        >
          Retry connection
        </Button>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-gray-500">Redirecting to login...</div>
      </div>
    );
  }

  if (organization === null) {
    return (
      <div className="p-6">
        <p role="alert" className="mb-4">
          Your account is not active in any organization. Ask your admin to turn
          it on.
        </p>
        <Button
          busy={loggingOut}
          className="border rounded-lg px-4 py-3"
          onClick={handleLogout}
        >
          Sign out
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 bg-surface border-r border-gray-200 fixed h-full">
        <div className="p-6 border-b border-gray-200">
          <h1 className="text-xl font-bold text-gray-900 break-words">
            {organization?.name}
          </h1>
          <p className="text-xs text-gray-500 mt-1">Financial Controls</p>
        </div>
        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {pages.map((item) => {
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={twMerge(
                  'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900',
                )}
              >
                <item.icon className="w-5 h-5" />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="p-4 border-t border-gray-200">
          <ThemeSwitch />
          <Button
            busy={loggingOut}
            onClick={handleLogout}
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 w-full"
          >
            <LogOut className="w-5 h-5" />
            Sign Out
          </Button>
        </div>
      </aside>

      {/* Mobile Header */}
      <div className="lg:hidden fixed top-0 left-0 right-0 bg-surface border-b border-gray-200 z-50 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] flex items-center justify-between">
        <h1 className="text-lg font-bold text-gray-900 truncate">
          {organization?.name}
        </h1>
        <button
          aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen(!mobileOpen)}
          className="p-2 rounded-lg hover:bg-gray-100"
        >
          {mobileOpen ? (
            <X className="w-5 h-5" />
          ) : (
            <Menu className="w-5 h-5" />
          )}
        </button>
      </div>

      {/* Mobile Menu */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-black/50"
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="w-72 max-w-[90vw] bg-surface h-full overflow-y-auto pb-24 p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <nav className="space-y-1 mt-[calc(3rem+env(safe-area-inset-top))]">
              {pages.map((item) => {
                const isActive = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={twMerge(
                      'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-gray-600 hover:bg-gray-100',
                    )}
                  >
                    <item.icon className="w-5 h-5" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <div className="mt-4">
              <ThemeSwitch />
            </div>
            <Button
              busy={loggingOut}
              onClick={handleLogout}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 w-full"
            >
              <LogOut className="w-5 h-5" />
              Sign Out
            </Button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-w-0 lg:ml-64 pb-24 lg:pb-0">
        <div className="lg:hidden h-[calc(4.25rem+env(safe-area-inset-top))]" />
        <OfflineStatus userId={userId} onRefresh={showNewData} />
        <Fragment key={`${userId} ${refresh}`}>{children}</Fragment>
      </main>
      <nav
        aria-label="Mobile navigation"
        className="mobile-bottom-nav lg:hidden fixed bottom-0 inset-x-0 z-50 grid grid-cols-5 border-t border-gray-200 bg-surface"
      >
        {[navItems[0], navItems[1], navItems[2], navItems[6]].map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-current={pathname === item.href ? 'page' : undefined}
            className={twMerge(
              'flex min-h-16 flex-col items-center justify-center gap-1 text-xs',
              pathname === item.href
                ? 'text-blue-700 bg-blue-50'
                : 'text-slate-600',
            )}
          >
            <item.icon className="size-5" />
            {item.href === '/pos'
              ? 'Checkout'
              : item.href === '/credit'
                ? 'Credit'
                : item.label}
          </Link>
        ))}
        <button
          aria-label="More pages"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen(!mobileOpen)}
          className="flex flex-col items-center justify-center gap-1 text-xs text-slate-600"
        >
          <Menu className="size-5" />
          More
        </button>
      </nav>
    </div>
  );
}
