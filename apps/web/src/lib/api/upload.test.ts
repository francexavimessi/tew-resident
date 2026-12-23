import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { uploadRequest } from './upload';

/** The request the browser would send; the test plays the server. */
class FakeXhr {
  static last: FakeXhr;
  upload: Record<string, ((event: unknown) => void) | undefined> = {};
  status = 0;
  responseText = '';
  timeout = 0;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;
  headers: Record<string, string> = {};
  open = vi.fn();
  send = vi.fn();
  constructor() {
    FakeXhr.last = this;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
    this.onload?.();
  }
}

const schema = z.object({ id: z.string() });
const body = new FormData();
const start = (onProgress?: (sent: number) => void) =>
  uploadRequest('POST', '/api/admin/x', { body, schema, onProgress });

beforeEach(() => vi.stubGlobal('XMLHttpRequest', FakeXhr));
afterEach(() => vi.unstubAllGlobals());

describe('uploadRequest', () => {
  it('sends the form and returns the data of the answer', async () => {
    const result = start();
    const { last } = FakeXhr;
    expect(last.open).toHaveBeenCalledWith('POST', '/api/admin/x');
    expect(last.send).toHaveBeenCalledWith(body);
    // The browser adds the boundary itself.
    expect(Object.keys(last.headers)).toEqual(['accept']);
    expect(last.timeout).toBeGreaterThan(60_000);
    last.answer(201, { data: { id: 'a' } });
    await expect(result).resolves.toEqual({ id: 'a' });
  });

  it('tells how much was really sent, and nothing when the browser does not know', async () => {
    const seen: number[] = [];
    const result = start((sent) => seen.push(sent));
    const { last } = FakeXhr;
    last.upload.onprogress?.({ lengthComputable: true, loaded: 25, total: 100 });
    last.upload.onprogress?.({ lengthComputable: false, loaded: 50, total: 0 });
    last.upload.onload?.({});
    last.answer(201, { data: { id: 'a' } });
    await result;
    expect(seen).toEqual([0.25, 1]);
  });

  it('gives the error of the API, with the time to wait', async () => {
    const result = start();
    FakeXhr.last.answer(503, { error: { code: 'SERVER_BUSY', message: 'รอ', retryAfter: 10 } });
    await expect(result).rejects.toMatchObject({ code: 'SERVER_BUSY', retryAfter: 10 });
  });

  it('gives a Thai message for the page of a proxy', async () => {
    const result = start();
    FakeXhr.last.answer(413, '<html>Request Entity Too Large</html>');
    await expect(result).rejects.toMatchObject({ status: 413, code: 'FILE_TOO_LARGE' });
  });

  it.each(['onerror', 'ontimeout', 'onabort'] as const)('is NETWORK after %s', async (event) => {
    const result = start();
    FakeXhr.last[event]?.();
    await expect(result).rejects.toMatchObject({ status: 0, code: 'NETWORK' });
  });
});
