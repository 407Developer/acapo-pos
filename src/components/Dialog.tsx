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
  const panel = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = panel.current;
    const opener = document.activeElement;
    dialog?.showModal();
    dialog?.focus();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!busy) onClose();
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [busy, onClose]);

  return (
    <dialog
      ref={panel}
      aria-label={title}
      tabIndex={-1}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
      className="m-auto bg-surface text-foreground rounded-xl p-5 w-[calc(100%-2rem)] max-w-md max-h-[90dvh] overflow-y-auto scroll-pt-24 space-y-4 outline-none backdrop:bg-black/50"
    >
      <h2 className="font-semibold text-lg break-words">{title}</h2>
      {error && (
        <p
          role="alert"
          className="sticky top-0 z-10 p-3 rounded-lg text-sm bg-red-100 text-red-800"
        >
          {error}
        </p>
      )}
      {children}
    </dialog>
  );
}
