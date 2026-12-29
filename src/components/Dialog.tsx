'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export function Dialog({
  title,
  busy = false,
  error,
  onClose,
  children,
}: {
  title: string;
  busy?: boolean;
  error?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement;
    panel.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [busy, onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 p-4 flex items-center justify-center">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="bg-white rounded-xl p-5 w-full max-w-md max-h-[90dvh] overflow-y-auto space-y-4 outline-none"
      >
        <h2 className="font-semibold text-lg break-words">{title}</h2>
        {error && (
          <p
            role="alert"
            className="p-3 rounded-lg text-sm bg-red-100 text-red-800"
          >
            {error}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
