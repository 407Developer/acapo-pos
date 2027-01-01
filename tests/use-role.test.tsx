// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
import { organizationChanged } from '@/lib/use-organization';
import { useRole } from '@/lib/use-role';

it('ignores an older answer that arrives after a newer one', async () => {
  const late = Promise.withResolvers();
  rpc
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ data: 'cashier', error: null });
  const { result } = renderHook(() => useRole());
  act(organizationChanged);
  await waitFor(() => expect(result.current.role).toBe('cashier'));
  await act(async () => late.resolve({ data: 'admin', error: null }));
  expect(result.current.role).toBe('cashier');
});
