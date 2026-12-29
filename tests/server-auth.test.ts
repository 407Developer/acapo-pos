import bcrypt from 'bcryptjs';
import { beforeEach, expect, it, vi } from 'vitest';
import { verifyManagerPin, type serviceClient } from '@/lib/server-auth';

const hash = bcrypt.hashSync('1234', 4);
const rpc = vi.fn();
const db = {
  rpc,
  from: () => ({ delete: () => ({ eq: async () => ({ error: null }) }) }),
} as unknown as ReturnType<typeof serviceClient>;

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: true, error: null });
});

it('records a wrong PIN and still refuses it when recording fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  rpc.mockImplementation(async (name: string) =>
    name === 'app_log_access'
      ? { data: null, error: { message: 'offline' } }
      : { data: true, error: null },
  );
  await expect(verifyManagerPin(db, 'u1', hash, '9999')).rejects.toThrow(
    'Incorrect PIN',
  );
  expect(rpc).toHaveBeenCalledWith('app_log_access', {
    p_user_id: 'u1',
    p_action: 'PIN_FAILED',
  });
});

it('records nothing for the right PIN', async () => {
  await verifyManagerPin(db, 'u1', hash, '1234');
  expect(rpc).toHaveBeenCalledTimes(1);
});
