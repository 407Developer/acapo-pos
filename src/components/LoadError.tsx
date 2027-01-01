import { Button } from '@/components/Loading';

export function LoadError({ message }: { message: string }) {
  return (
    <div className="p-6">
      <p role="alert" className="text-red-700 mb-4">
        {message}
      </p>
      <Button
        className="border p-3 rounded-lg"
        onClick={() => window.location.reload()}
      >
        Retry loading
      </Button>
    </div>
  );
}

export function StaleNotice() {
  return (
    <p
      role="status"
      className="mb-4 p-3 rounded-lg text-sm bg-yellow-100 text-yellow-800"
    >
      Could not refresh. These are the last figures loaded.
    </p>
  );
}
