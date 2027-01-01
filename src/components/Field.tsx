import type { InputHTMLAttributes } from 'react';

export const fieldClass =
  'block w-full min-h-11 mt-1 border border-gray-300 rounded-lg px-3 py-2 bg-surface text-base font-normal focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100';

export function Field({
  label,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block text-sm font-medium text-gray-700">
      {label}
      <input {...props} className={fieldClass} />
    </label>
  );
}
