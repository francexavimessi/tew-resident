import { describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { loadEnv } from '../../config/env';
import { MAX_UPLOAD_BYTES } from '../../db/schema/files';
import { readUpload } from './multipart';

const env = loadEnv({
  DATABASE_URL: 'postgres://localhost:5432/tew_resident_test',
  NODE_ENV: 'test',
  LOG_LEVEL: 'info',
});

/** A POST must come from the site (origin-check.ts): the default PUBLIC_SITE_URL. */
const ORIGIN = { origin: 'http://localhost:3000' };
const BOUNDARY = '----tew-test-boundary';

interface Part {
  name: string;
  data: Buffer | string;
  filename?: string;
  contentType?: string;
}

function multipart(parts: Part[]) {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const disposition =
      part.filename === undefined
        ? `form-data; name="${part.name}"`
        : `form-data; name="${part.name}"; filename="${part.filename}"`;
    const headers = [`Content-Disposition: ${disposition}`];
    if (part.contentType) headers.push(`Content-Type: ${part.contentType}`);
    chunks.push(Buffer.from(`--${BOUNDARY}\r\n${headers.join('\r\n')}\r\n\r\n`));
    chunks.push(typeof part.data === 'string' ? Buffer.from(part.data) : part.data);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { ...ORIGIN, 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  };
}

function file(bytes: number, filename = 'photo.jpg'): Part {
  return { name: 'file', data: Buffer.alloc(bytes, 1), filename, contentType: 'image/jpeg' };
}

/** buildApp with a test-only route that reads one upload; production has no such route in P1. */
function buildTestApp() {
  const logLines: string[] = [];
  const app = buildApp(env, {
    logDestination: { write: (line: string) => void logLines.push(line) },
  });
  app.post('/test-upload', { config: { access: 'PUBLIC' } }, async (request) => {
    const upload = await readUpload(request);
    return { data: { size: upload.file?.length ?? null, fields: upload.fields } };
  });
  return { app, logText: () => logLines.join('') };
}

type Body = { data: { size: number | null; fields: Record<string, string> } };
type ErrorBody = { error: { code: string; message: string } };

describe('readUpload (multipart, AC-22)', () => {
  it(`accepts one file of exactly ${MAX_UPLOAD_BYTES} bytes with its text fields`, async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/test-upload',
      ...multipart([
        { name: 'category', data: 'ROOM' },
        file(MAX_UPLOAD_BYTES),
        { name: 'caption', data: 'ห้องนอน' },
      ]),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Body>().data).toEqual({
      size: MAX_UPLOAD_BYTES,
      fields: { category: 'ROOM', caption: 'ห้องนอน' },
    });
  });

  it(`rejects a file of ${MAX_UPLOAD_BYTES + 1} bytes with 413`, async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/test-upload',
      ...multipart([file(MAX_UPLOAD_BYTES + 1)]),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json<ErrorBody>().error.code).toBe('FILE_TOO_LARGE');
  });

  it('rejects a second file in the same request with 400', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/test-upload',
      ...multipart([file(10), { ...file(10, 'second.jpg') }]),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<ErrorBody>().error.code).toBe('VALIDATION');
  });

  it('rejects a file sent under another field name with 400', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/test-upload',
      ...multipart([{ ...file(10), name: 'photo' }]),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<ErrorBody>().error.code).toBe('VALIDATION');
  });

  it('returns no file when none was sent, leaving the decision to the route', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/test-upload',
      ...multipart([{ name: 'caption', data: 'x' }]),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Body>().data).toEqual({ size: null, fields: { caption: 'x' } });
  });

  it('rejects a request that is not multipart with 415', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/test-upload',
      headers: ORIGIN,
      payload: { a: 1 },
    });
    expect(res.statusCode).toBe(415);
    expect(res.json<ErrorBody>().error.code).toBe('UNSUPPORTED_FILE_TYPE');
  });

  it('never logs the file name the client sent', async () => {
    const { app, logText } = buildTestApp();
    await app.inject({
      method: 'POST',
      url: '/test-upload',
      ...multipart([file(10, 'sentinel-private-name.jpg')]),
    });
    await app.inject({
      method: 'POST',
      url: '/test-upload',
      ...multipart([file(MAX_UPLOAD_BYTES + 1, 'sentinel-private-name.jpg')]),
    });
    expect(logText()).not.toContain('sentinel-private-name');
  });
});
