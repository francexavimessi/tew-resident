import type { AdminPhoto } from '@tew-resident/shared/schemas/photos';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makePhoto, makePicture } from '@/test/admin-fixtures';

import { createPhotoUploads, type PhotoUploads } from './photo-uploads';

const network = () => new ApiError(0, 'NETWORK', 'x');
const busy = () => new ApiError(503, 'SERVER_BUSY', 'ยุ่ง', undefined, 10);

/** Stands in for the server: what it has stored. */
let stored: AdminPhoto[];
const store = () => {
  stored = [...stored, makePhoto(stored.length + 1)];
  return stored;
};
const send =
  vi.fn<
    (file: File, category: string, onProgress: (sent: number) => void) => Promise<AdminPhoto[]>
  >();
const read = vi.fn<() => Promise<AdminPhoto[]>>();
const createObjectURL = vi.fn((file: Blob | MediaSource) => `blob:${(file as File).name}`);
const revokeObjectURL = vi.fn<(url: string) => void>();
const onPhotos = vi.fn();
const onEnd = vi.fn();
let uploads: PhotoUploads;
const pictures = (...names: string[]) => names.map((name) => makePicture(name));
const sentNames = () => send.mock.calls.map(([file]) => file.name);
const rows = () => uploads.getState().items.map(({ name, status }) => `${name}: ${status}`);
/** Lets everything go on for this long. */
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

function begin(count = 0) {
  stored = Array.from({ length: count }, (_, index) => makePhoto(index + 1));
  uploads = createPhotoUploads({ photos: stored, send, read });
  uploads.handle({ onPhotos, onEnd });
}

beforeEach(() => {
  vi.useFakeTimers();
  URL.createObjectURL = createObjectURL.mockClear();
  URL.revokeObjectURL = revokeObjectURL.mockClear();
  for (const mock of [onPhotos, onEnd]) mock.mockReset();
  send.mockReset().mockImplementation(() => Promise.resolve(store()));
  read.mockReset().mockImplementation(() => Promise.resolve(stored));
  begin();
});
afterEach(() => vi.useRealTimers());

describe('the queue', () => {
  it('sends one picture after the other', async () => {
    const answers: (() => void)[] = [];
    send.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(store()))));
    void uploads.add(pictures('1.jpg', '2.jpg', '3.jpg'), 'BATHROOM');
    await pass();
    expect(sentNames()).toEqual(['1.jpg']);
    expect(send.mock.calls[0]?.[1]).toBe('BATHROOM');
    expect(rows()).toEqual(['1.jpg: sending', '2.jpg: waiting', '3.jpg: waiting']);
    answers[0]?.();
    await pass();
    expect(sentNames()).toEqual(['1.jpg', '2.jpg']);
    expect(rows()).toEqual(['2.jpg: sending', '3.jpg: waiting']);
    expect(uploads.getState()).toMatchObject({ added: 1, total: 3, isRunning: true });
    answers[1]?.();
    await pass();
    answers[2]?.();
    await pass();
    expect(uploads.getState()).toMatchObject({ items: [], added: 3, isRunning: false });
    expect(onPhotos).toHaveBeenLastCalledWith(stored);
    expect(onEnd).toHaveBeenCalledWith({ added: 3, failed: 0, skipped: 0 }, false);
  });

  it('shows how much was sent, and no number before that is known', async () => {
    let progress: (sent: number) => void = () => undefined;
    send.mockImplementation((_file, _category, onProgress) => {
      progress = onProgress;
      return new Promise(() => undefined);
    });
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass();
    expect(uploads.getState().items[0]?.sent).toBeNull();
    progress(0.4);
    expect(uploads.getState().items[0]?.sent).toBe(0.4);
  });

  it('never sends a file that fails the check, and sends the others', async () => {
    void uploads.add([makePicture('bad.jpg', [1, 2, 3]), ...pictures('good.jpg')], 'ROOM');
    await pass();
    expect(sentNames()).toEqual(['good.jpg']);
    expect(uploads.getState().items).toEqual([
      expect.objectContaining({
        name: 'bad.jpg',
        status: 'failed',
        canRetry: false,
        reason: expect.stringMatching(/JPG, PNG หรือ WebP/),
      }),
    ]);
  });

  it('goes on after a picture the server refuses, and keeps its name and reason', async () => {
    send.mockRejectedValueOnce(new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'เปิดไฟล์รูปไม่ได้'));
    void uploads.add(pictures('1.jpg', '2.jpg'), 'ROOM');
    await pass();
    expect(sentNames()).toEqual(['1.jpg', '2.jpg']);
    expect(uploads.getState().items).toEqual([
      expect.objectContaining({ name: '1.jpg', reason: 'เปิดไฟล์รูปไม่ได้', canRetry: false }),
    ]);
    expect(onEnd).toHaveBeenCalledWith({ added: 1, failed: 1, skipped: 0 }, false);
  });

  it('drops one that is waiting, and never the one that is being sent', async () => {
    send.mockImplementation(() => new Promise(() => undefined));
    void uploads.add(pictures('1.jpg', '2.jpg', '3.jpg'), 'ROOM');
    await pass();
    const [first, second] = uploads.getState().items;
    uploads.remove(first?.key ?? -1);
    uploads.remove(second?.key ?? -1);
    expect(rows()).toEqual(['1.jpg: sending', '3.jpg: waiting']);
    expect(uploads.getState().total).toBe(2);
  });
});

describe('a busy server', () => {
  it('is asked again after the time it gave', async () => {
    send.mockRejectedValueOnce(busy());
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass(9_000);
    expect(rows()).toEqual(['1.jpg: busy']);
    expect(send).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(uploads.getState().added).toBe(1);
  });

  it('is not asked for ever, and the picture can be tried again', async () => {
    send.mockRejectedValue(busy());
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass(600_000);
    expect(send.mock.calls.length).toBeLessThan(10);
    expect(uploads.getState().items[0]).toMatchObject({ status: 'failed', canRetry: true });
  });

  it('is not asked for a picture that was dropped while waiting', async () => {
    send.mockRejectedValueOnce(busy());
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass();
    uploads.remove(uploads.getState().items[0]?.key ?? -1);
    await pass(60_000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('no answer', () => {
  it('reads the list, and does not send again what is there', async () => {
    send.mockImplementationOnce(() => {
      store();
      return Promise.reject(network());
    });
    void uploads.add(pictures('1.jpg', '2.jpg'), 'ROOM');
    await pass();
    expect(sentNames()).toEqual(['1.jpg', '2.jpg']);
    expect(uploads.getState()).toMatchObject({ items: [], added: 2 });
    expect(stored).toHaveLength(2);
  });

  it('waits for a server that is still working on the picture', async () => {
    send.mockRejectedValueOnce(network());
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass();
    expect(rows()).toEqual(['1.jpg: checking']);
    store();
    await pass(10_000);
    expect(uploads.getState()).toMatchObject({ items: [], added: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('finds a picture that came in late, even after others were added, before it is sent again', async () => {
    send.mockRejectedValueOnce(network());
    // The first is stored only just before the second.
    send.mockImplementationOnce(() => {
      store();
      return Promise.resolve(store());
    });
    void uploads.add(pictures('late.jpg', '2.jpg'), 'ROOM');
    await pass(60_000);
    expect(uploads.getState()).toMatchObject({ items: [], added: 2 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('reads the list once more before a retry', async () => {
    send.mockRejectedValueOnce(network());
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass(60_000);
    expect(uploads.getState().items[0]).toMatchObject({ status: 'failed', canRetry: true });
    store();
    uploads.retry();
    await pass(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(uploads.getState()).toMatchObject({ items: [], added: 1 });
  });

  it('sends again when the picture is not there', async () => {
    send.mockRejectedValueOnce(network());
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass(60_000);
    uploads.retry();
    await pass(60_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(stored).toHaveLength(1);
  });

  it('and no list either: sends nothing more, and says so for each picture', async () => {
    send.mockRejectedValue(network());
    read.mockRejectedValue(network());
    void uploads.add(pictures('1.jpg', '2.jpg'), 'ROOM');
    await pass(60_000);
    expect(sentNames()).toEqual(['1.jpg']);
    const [first, second] = uploads.getState().items;
    expect(first?.reason).toMatch(/ไม่แน่ใจ/);
    expect(second?.reason).toMatch(/ยังไม่ได้ส่ง/);
    expect(uploads.getState().isRunning).toBe(false);
  });
});

it('stops when nothing more can work, such as after the session has ended', async () => {
  send.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'x'));
  void uploads.add(pictures('1.jpg', '2.jpg'), 'ROOM');
  await pass();
  expect(sentNames()).toEqual(['1.jpg']);
  expect(uploads.getState().stopped).toMatchObject({ code: 'UNAUTHENTICATED' });
  expect(uploads.getState().items.map(({ canRetry }) => canRetry)).toEqual([true, true]);
});

describe('more pictures than fit', () => {
  beforeEach(() => begin(18));

  it('says how many fit and sends nothing until that is chosen', async () => {
    void uploads.add(
      [...pictures('1.jpg', '2.jpg'), makePicture('bad.jpg', [1]), ...pictures('3.jpg')],
      'ROOM',
    );
    await pass();
    expect(uploads.getState().tooMany).toEqual({ chosen: 3, fit: 2 });
    expect(send).not.toHaveBeenCalled();
    uploads.sendFitting();
    await pass();
    expect(sentNames()).toEqual(['1.jpg', '2.jpg']);
    expect(uploads.getState().tooMany).toBeNull();
  });

  it('can be left', async () => {
    void uploads.add(pictures('1.jpg', '2.jpg', '3.jpg'), 'ROOM');
    await pass();
    uploads.sendNone();
    await pass();
    expect(send).not.toHaveBeenCalled();
    expect(uploads.getState().tooMany).toBeNull();
  });

  it('counts those on their way', async () => {
    send.mockImplementation(() => new Promise(() => undefined));
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass();
    void uploads.add(pictures('2.jpg', '3.jpg'), 'ROOM');
    await pass();
    expect(uploads.getState().tooMany).toEqual({ chosen: 2, fit: 1 });
  });
});

describe('closing', () => {
  it('sends nothing more, finishes the one on its way, and tells what became of it', async () => {
    let answer = () => undefined as void;
    send.mockImplementation(() => new Promise((resolve) => (answer = () => resolve(store()))));
    void uploads.add(pictures('1.jpg', '2.jpg', '3.jpg'), 'ROOM');
    await pass();
    uploads.close();
    expect(onEnd).not.toHaveBeenCalled();
    answer();
    await pass();
    expect(send).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith({ added: 1, failed: 0, skipped: 2 }, true);
  });

  it('says nothing when nothing was going on', () => {
    uploads.close();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('can be opened again (React does so in development)', async () => {
    uploads.close();
    uploads.open();
    void uploads.add(pictures('1.jpg'), 'ROOM');
    await pass();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

it('gives every preview back to the browser', async () => {
  send.mockRejectedValueOnce(new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'x'));
  send.mockResolvedValueOnce([makePhoto(1)]);
  send.mockImplementation(() => new Promise(() => undefined));
  void uploads.add(pictures('failed', 'done', 'sending', 'waiting'), 'ROOM');
  await pass();
  uploads.close();
  expect(createObjectURL).toHaveBeenCalledTimes(4);
  expect(revokeObjectURL.mock.calls.map(([url]) => url).sort()).toEqual([
    'blob:done',
    'blob:failed',
    'blob:sending',
    'blob:waiting',
  ]);
});
