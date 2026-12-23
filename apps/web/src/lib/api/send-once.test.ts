import { describe, expect, it, vi } from 'vitest';

import { ApiError } from './error';
import { isUnclear, sendOnce } from './send-once';

const network = () => new ApiError(0, 'NETWORK', 'x');

describe('isUnclear', () => {
  it.each(['SERVER_BUSY', 'CAPTCHA_UNAVAILABLE'])('is false for %s: nothing was done', (code) => {
    expect(isUnclear(new ApiError(503, code, 'x'))).toBe(false);
  });
  it('is true without an answer', () => {
    expect(isUnclear(network())).toBe(true);
  });
});

describe('sendOnce', () => {
  it('returns the answer, without reading anything again', async () => {
    const check = vi.fn();
    await expect(sendOnce(() => Promise.resolve('ok'), check)).resolves.toBe('ok');
    expect(check).not.toHaveBeenCalled();
  });

  it('passes on a clear refusal: nothing was saved', async () => {
    const check = vi.fn();
    const refusal = new ApiError(409, 'ROOM_IN_USE', 'x');
    await expect(sendOnce(() => Promise.reject(refusal), check)).rejects.toBe(refusal);
    expect(check).not.toHaveBeenCalled();
  });

  it.each([
    ['no answer', network()],
    ['a proxy timeout', new ApiError(504, 'INTERNAL', 'x')],
    ['an answer that cannot be read', new ApiError(200, 'INTERNAL', 'x')],
  ])('after %s, finds that it was saved', async (_, error) => {
    const send = vi.fn(() => Promise.reject(error));
    await expect(sendOnce(send, () => Promise.resolve('saved'))).resolves.toBe('saved');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('says that nothing was saved only after it has looked', async () => {
    await expect(
      sendOnce(
        () => Promise.reject(network()),
        () => Promise.resolve(undefined),
      ),
    ).rejects.toMatchObject({ code: 'NETWORK', message: expect.stringContaining('ยังไม่ได้บันทึก') });
  });

  it('says that it does not know when it cannot look either', async () => {
    await expect(
      sendOnce(
        () => Promise.reject(network()),
        () => Promise.reject(network()),
      ),
    ).rejects.toMatchObject({ code: 'UNKNOWN_RESULT', message: expect.stringContaining('ไม่แน่ใจ') });
  });
});
