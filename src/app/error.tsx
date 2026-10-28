'use client';
import { Button } from '@/components/Loading';
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <div className="p-6">
      <h1 className="text-xl font-semibold mb-3">This page could not load</h1>
      <p className="mb-4">Check your connection and try again.</p>
      <Button
        onClick={reset}
        className="rounded-lg bg-blue-600 text-white px-4 py-3"
      >
        Try again
      </Button>
    </div>
  );
}
