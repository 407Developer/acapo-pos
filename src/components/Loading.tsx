import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';

export function Spinner() {
  return (
    <LoaderCircle
      aria-hidden="true"
      className="inline-block size-4 shrink-0 animate-spin"
    />
  );
}

export function Button({
  busy = false,
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <button {...props} disabled={disabled || busy} aria-busy={busy}>
      {busy && (
        <span className="mr-2 inline-flex align-middle">
          <Spinner />
        </span>
      )}
      {children}
    </button>
  );
}

export function PageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading page"
      className="p-4 sm:p-6 space-y-6"
    >
      <span className="sr-only">Loading…</span>
      <div className="h-8 w-48 rounded bg-slate-200 animate-pulse" />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-28 rounded-xl bg-slate-200 animate-pulse" />
        ))}
      </div>
      <div className="rounded-xl bg-surface p-4 space-y-4">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-10 rounded bg-slate-100 animate-pulse" />
        ))}
      </div>
    </div>
  );
}
