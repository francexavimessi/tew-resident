import type { PhotoCategory } from '@tew-resident/shared/photo-alt';
import { type AdminPhoto, MAX_PHOTOS } from '@tew-resident/shared/schemas/photos';

import { ApiError, toApiError } from '@/lib/api/error';
import { isUnclear } from '@/lib/api/send-once';
import { waitWhileBusy } from '@/lib/api/wait-while-busy';
import { pictureProblem } from '@/lib/pictures';

/**
 * The pictures on their way to one room or room type (AC-40), without React: they go on when the
 * dialog that started them has closed.
 *
 * One at a time, because the server works on two at a time for everybody. After no answer the list
 * of photos is read again, and a photo in it that nobody can account for is the one that seemed
 * lost: so a picture is never sent twice. (Unless another admin adds one to the same room at that
 * very moment: then this one says that it is there when it is not, and can be added again.)
 */

export type UploadStatus =
  | 'waiting'
  | 'sending'
  /** The server had no room for it; it is asked again shortly. */
  | 'busy'
  /** No answer came: reading the list to see whether it is there. */
  | 'checking'
  | 'failed';

export interface UploadItem {
  key: number;
  name: string;
  /** An address of the browser for the picture; null for a file that is not one. */
  preview: string | null;
  status: UploadStatus;
  /** How much was sent, 0 to 1. Null: not known. */
  sent: number | null;
  /** Of a failure. */
  reason: string | null;
  canRetry: boolean;
}

export interface UploadsState {
  /** Those that are not stored yet, in the order they were chosen. */
  items: readonly UploadItem[];
  /** Of this run: stored, and all of them. */
  added: number;
  total: number;
  isRunning: boolean;
  /** More were chosen than fit; nothing is sent until sendFitting or sendNone. */
  tooMany: { chosen: number; fit: number } | null;
  /** Why the rest was not sent either. */
  stopped: ApiError | null;
}

export interface UploadsResult {
  added: number;
  failed: number;
  /** Not sent, because the dialog was closed. */
  skipped: number;
}

/** Whom to tell. */
export interface UploadsHandlers {
  /** The server's list, whenever it was read. */
  onPhotos: (photos: AdminPhoto[]) => void;
  /** Nothing is left to do; `isClosed` after close(). */
  onEnd: (result: UploadsResult, isClosed: boolean) => void;
}

export interface PhotoUploadsOptions {
  /** Those there are already. */
  photos: readonly AdminPhoto[];
  /** Answers with all photos. */
  send: (
    file: File,
    category: PhotoCategory,
    onProgress: (sent: number) => void,
  ) => Promise<AdminPhoto[]>;
  read: () => Promise<AdminPhoto[]>;
}

export interface PhotoUploads {
  getState: () => UploadsState;
  subscribe: (listener: () => void) => () => void;
  /** The last ones given are still told after close(). */
  handle: (handlers: UploadsHandlers) => void;
  add: (files: readonly File[], category: PhotoCategory) => Promise<void>;
  sendFitting: () => void;
  sendNone: () => void;
  /** Everything that failed and may work now, or only this one. */
  retry: (key?: number) => void;
  /** Takes one off the list, unless it is being sent. */
  remove: (key: number) => void;
  removeWaiting: () => void;
  /** The photos were changed in another way. */
  setPhotos: (photos: readonly AdminPhoto[]) => void;
  open: () => void;
  /** Sends nothing more. What is being sent goes on. */
  close: () => void;
}

/** After no answer: the server may still be at work on the picture. */
const CHECK_AFTER_MS = [0, 3_000, 6_000];

/** Errors about this one picture. After any other clear refusal the next would be refused too. */
const ABOUT_THE_FILE = ['FILE_TOO_LARGE', 'UNSUPPORTED_FILE_TYPE'];

const EMPTY: UploadsState = {
  items: [],
  added: 0,
  total: 0,
  isRunning: false,
  tooMany: null,
  stopped: null,
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Source {
  file: File;
  category: PhotoCategory;
  /** Sent, but without an answer: it may be stored. */
  isLost: boolean;
}

export function createPhotoUploads({ photos, send, read }: PhotoUploadsOptions): PhotoUploads {
  let state = EMPTY;
  let count = photos.length;
  let isClosed = false;
  let handlers: UploadsHandlers | null = null;
  let result: UploadsResult = { added: 0, failed: 0, skipped: 0 };
  let nextKey = 0;
  let held: { files: File[]; category: PhotoCategory } | null = null;
  const known = new Set(photos.map(({ id }) => id));
  const sources = new Map<number, Source>();
  const listeners = new Set<() => void>();

  function set(changes: Partial<UploadsState>) {
    state = { ...state, ...changes };
    for (const listener of listeners) listener();
  }
  const find = (key: number) => state.items.find((item) => item.key === key);
  const change = (key: number, changes: Partial<UploadItem>) =>
    set({ items: state.items.map((item) => (item.key === key ? { ...item, ...changes } : item)) });

  function drop(keys: readonly number[]) {
    for (const { key, preview } of state.items) {
      if (!keys.includes(key)) continue;
      if (preview !== null) URL.revokeObjectURL(preview);
      sources.delete(key);
    }
    set({ items: state.items.filter(({ key }) => !keys.includes(key)) });
  }

  function done(key: number) {
    drop([key]);
    result.added += 1;
    set({ added: state.added + 1 });
  }

  function fail(key: number, reason: string, canRetry: boolean) {
    result.failed += 1;
    change(key, { status: 'failed', sent: null, reason, canRetry });
  }

  function setPhotos(list: readonly AdminPhoto[]) {
    count = list.length;
    for (const { id } of list) known.add(id);
  }

  /** `answered`: how many of the new photos in this list are known to be of the last request. */
  function takeIn(list: AdminPhoto[], answered: 0 | 1) {
    let unexplained = list.filter(({ id }) => !known.has(id)).length - answered;
    setPhotos(list);
    for (const { key } of state.items) {
      if (unexplained <= 0) break;
      if (!sources.get(key)?.isLost) continue;
      unexplained -= 1;
      done(key);
    }
    handlers?.onPhotos(list);
  }

  /** Whether a lost picture turned up. Null: the list cannot be read either. */
  async function isThere(key: number, delays: readonly number[]): Promise<boolean | null> {
    change(key, { status: 'checking', sent: null, reason: null });
    let wasRead = false;
    for (const delay of delays) {
      if (delay > 0) await pause(delay);
      try {
        takeIn(await read(), 0);
        wasRead = true;
      } catch {
        wasRead = false;
      }
      if (!find(key)) return true;
    }
    return wasRead ? false : null;
  }

  function stop(error: ApiError) {
    for (const { key, status } of state.items) {
      if (status === 'waiting') fail(key, 'ยังไม่ได้ส่ง', true);
    }
    set({ stopped: error });
  }

  function stopUnsure(key: number) {
    fail(key, 'ไม่แน่ใจว่าส่งสำเร็จหรือยัง ถ้ากดลองใหม่ ระบบจะตรวจให้ก่อน ไม่ส่งรูปซ้ำ', true);
    stop(new ApiError(0, 'NETWORK', 'เชื่อมต่อกับระบบไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วกดลองใหม่'));
  }

  async function sendOne(key: number, source: Source) {
    if (source.isLost) {
      const found = await isThere(key, [0]);
      if (found === true) return;
      if (found === null) return stopUnsure(key);
      source.isLost = false;
    }
    try {
      const list = await waitWhileBusy(
        () => {
          change(key, { status: 'sending', sent: null });
          return send(source.file, source.category, (sent) => change(key, { sent }));
        },
        {
          onBusy: () => change(key, { status: 'busy', sent: null }),
          isWanted: () => find(key) !== undefined,
        },
      );
      if (list === undefined) return;
      done(key);
      takeIn(list, 1);
    } catch (failure) {
      const error = toApiError(failure);
      if (isUnclear(error)) {
        source.isLost = true;
        // A 500 is an answer: nothing is going on any more.
        const found = await isThere(key, error.status === 500 ? [0] : CHECK_AFTER_MS);
        if (found === null) stopUnsure(key);
        else if (!found) fail(key, 'ระบบไม่ตอบกลับ และยังไม่พบรูปนี้ในรายการ กรุณาลองใหม่', true);
        return;
      }
      const isAboutFile = ABOUT_THE_FILE.includes(error.code);
      fail(key, error.fields?.file ?? error.message, !isAboutFile);
      if (!isAboutFile && error.code !== 'SERVER_BUSY') stop(error);
    }
  }

  async function run() {
    if (state.isRunning) return;
    result = { added: 0, failed: 0, skipped: 0 };
    set({ isRunning: true, stopped: null });
    for (;;) {
      const next = state.items.find(({ status }) => status === 'waiting');
      const source = next && sources.get(next.key);
      if (!next || !source) break;
      await sendOne(next.key, source);
    }
    set({ isRunning: false });
    if (isClosed) drop(state.items.map(({ key }) => key));
    handlers?.onEnd(result, isClosed);
  }

  function queue(files: readonly File[], category: PhotoCategory) {
    if (files.length === 0 || isClosed) return;
    const items = files.map((file): UploadItem => {
      const key = (nextKey += 1);
      sources.set(key, { file, category, isLost: false });
      const preview = URL.createObjectURL(file);
      return {
        key,
        name: file.name,
        preview,
        status: 'waiting',
        sent: null,
        reason: null,
        canRetry: false,
      };
    });
    set({
      items: [...state.items, ...items],
      ...(state.isRunning
        ? { total: state.total + items.length }
        : { added: 0, total: items.length }),
    });
    void run();
  }

  function remove(keys: readonly number[]) {
    const waiting = state.items.filter(
      ({ key, status }) => keys.includes(key) && (status === 'waiting' || status === 'busy'),
    ).length;
    const removable = state.items.filter(
      ({ key, status }) => keys.includes(key) && status !== 'sending' && status !== 'checking',
    );
    drop(removable.map(({ key }) => key));
    if (waiting > 0) set({ total: state.total - waiting });
    return waiting;
  }
  const waitingKeys = () =>
    state.items
      .filter(({ status }) => status === 'waiting' || status === 'busy')
      .map(({ key }) => key);

  function release(take: number) {
    const files = held?.files.slice(0, take) ?? [];
    const category = held?.category ?? 'ROOM';
    held = null;
    set({ tooMany: null });
    queue(files, category);
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    handle(next) {
      handlers = next;
    },

    async add(files, category) {
      const problems = await Promise.all(files.map(pictureProblem));
      if (isClosed) return;
      const good = files.filter((_, index) => problems[index] === null);
      const bad = files.flatMap((file, index): UploadItem[] => {
        const reason = problems[index];
        if (typeof reason !== 'string') return [];
        const key = (nextKey += 1);
        return [
          {
            key,
            name: file.name,
            preview: null,
            status: 'failed',
            sent: null,
            reason,
            canRetry: false,
          },
        ];
      });
      if (bad.length > 0) set({ items: [...state.items, ...bad] });
      const onTheirWay = state.items.filter(({ status }) => status !== 'failed').length;
      const fit = Math.max(0, MAX_PHOTOS - count - onTheirWay);
      if (good.length > fit) {
        held = { files: good, category };
        set({ tooMany: { chosen: good.length, fit } });
      } else {
        queue(good, category);
      }
    },
    sendFitting: () => release(state.tooMany?.fit ?? 0),
    sendNone: () => release(0),

    retry(key) {
      const again = state.items.filter(
        (item) => item.canRetry && (key === undefined || item.key === key),
      );
      if (again.length === 0) return;
      const keys = again.map((item) => item.key);
      set({
        items: state.items.map((item) =>
          keys.includes(item.key)
            ? { ...item, status: 'waiting', reason: null, canRetry: false }
            : item,
        ),
        ...(state.isRunning
          ? { total: state.total + keys.length }
          : { added: 0, total: keys.length }),
      });
      void run();
    },
    remove: (key) => void remove([key]),
    removeWaiting: () => void remove(waitingKeys()),
    setPhotos,

    open() {
      isClosed = false;
    },
    close() {
      isClosed = true;
      held = null;
      result.skipped += remove(waitingKeys());
      // Those being sent are still counted when they are done.
      for (const { preview } of state.items) if (preview !== null) URL.revokeObjectURL(preview);
      set({ items: state.items.map((item) => ({ ...item, preview: null })), tooMany: null });
      if (!state.isRunning) drop(state.items.map(({ key }) => key));
    },
  };
}
