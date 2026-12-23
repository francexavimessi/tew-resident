import { describe, expect, it, vi } from 'vitest';

import { ApiError } from './error';
import { conflictOf, moveOnce } from './move-once';

const noAnswer = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));
const item = (status: string) => Promise.resolve({ status });
const move = (send: () => Promise<{ status: string }>, read = vi.fn(() => item('PENDING'))) =>
  moveOnce({ send, read, from: 'PENDING', to: 'APPROVED' });

describe('moveOnce', () => {
  it('returns the item as it is now', async () => {
    expect(await move(() => item('APPROVED'))).toEqual({ item: { status: 'APPROVED' } });
  });

  it.each(['INVALID_TRANSITION', 'HOLD_EXPIRED', 'NOT_FOUND'])(
    'calls %s a conflict, in the words of the API',
    async (code) => {
      expect(await move(() => Promise.reject(new ApiError(409, code, 'ถูกยกเลิกไปแล้ว')))).toEqual({
        conflict: 'ถูกยกเลิกไปแล้ว',
      });
    },
  );

  it('throws what the person can do something about', async () => {
    const error = new ApiError(400, 'VALIDATION', 'x', { reason: 'y' });
    await expect(move(() => Promise.reject(error))).rejects.toBe(error);
  });

  it('without an answer finds that it was done, and sends nothing again', async () => {
    const send = vi.fn(noAnswer);
    expect(
      await move(
        send,
        vi.fn(() => item('APPROVED')),
      ),
    ).toEqual({
      item: { status: 'APPROVED' },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('without an answer finds that somebody else did something else', async () => {
    const read = vi.fn(() => item('CANCELLED'));
    expect(await move(noAnswer, read)).toEqual({ conflict: expect.stringContaining('เปลี่ยน') });
  });

  it('without an answer says when it was not done', async () => {
    await expect(move(noAnswer)).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('has to be looked at again when nobody can tell', async () => {
    expect(await move(noAnswer, vi.fn(noAnswer))).toEqual({
      conflict: expect.stringContaining('ก่อนทำซ้ำ'),
    });
  });
});

it('conflictOf is null for any other error', () => {
  expect(conflictOf(new ApiError(409, 'ACTIVE_TENANCY_EXISTS', 'x'))).toBeNull();
  expect(conflictOf(new Error('x'))).toBeNull();
});
