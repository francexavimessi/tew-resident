import type * as SharpModule from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { jpeg, pdf } from '../../test/fixtures/files';
import { DomainError } from '../http/errors';
import type { StorageDriver } from './driver';
import { MAX_PICTURES_IN_PROGRESS, MAX_PICTURES_WAITING, storeUpload } from './uploads';

/** What one upload, and all of them together, may cost the process. */

const { opened } = vi.hoisted(() => ({ opened: [] as unknown[] }));

// The real sharp, with a record of every input it was given.
vi.mock('sharp', async (importOriginal) => {
  const original = await importOriginal<typeof SharpModule>();
  return {
    ...original,
    default: new Proxy(original.default, {
      apply(target, _thisArg, args: [SharpModule.SharpInput, SharpModule.SharpOptions?]) {
        opened.push(args[0]);
        return target(...args);
      },
    }),
  };
});

const storage: StorageDriver = {
  put: () => Promise.resolve(),
  get: () => Promise.resolve(null),
  deletePrefix: () => Promise.resolve(),
} as unknown as StorageDriver;

vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
  opened.length = 0;
});

it('opens the upload twice only: once for its size, once to decode it', async () => {
  const data = await jpeg();
  opened.length = 0;
  const { variants } = await storeUpload(storage, { kind: 'ROOM_PHOTO', data });
  expect(variants.length).toBeGreaterThan(2);
  expect(opened.filter((input) => input === data)).toHaveLength(2);
});

describe('many uploads at once', () => {
  const capacity = MAX_PICTURES_IN_PROGRESS + MAX_PICTURES_WAITING;

  it('refuses pictures over the queue with a retryable 503, and works again afterwards', async () => {
    const data = await jpeg();
    const upload = () => storeUpload(storage, { kind: 'MAINTENANCE_PHOTO', data });

    const pictures = Promise.allSettled(Array.from({ length: capacity + 2 }, upload));
    // A PDF needs no processing, so it does not wait.
    await expect(
      storeUpload(storage, { kind: 'PAYMENT_SLIP', data: pdf() }),
    ).resolves.toBeDefined();
    const results = await pictures;

    const refused = results.filter((result) => result.status === 'rejected');
    expect(refused).toHaveLength(2);
    for (const { reason } of refused) {
      expect(reason).toBeInstanceOf(DomainError);
      expect(reason).toMatchObject({ code: 'SERVER_BUSY', status: 503 });
      expect((reason as DomainError).retryAfter).toBeGreaterThan(0);
    }
    await expect(upload()).resolves.toBeDefined();
  });

  it('gives the place of a refused picture to the next one', async () => {
    const good = await jpeg();
    const broken = good.subarray(0, 200);
    for (let i = 0; i < capacity + 1; i += 1) {
      await expect(
        storeUpload(storage, { kind: 'MAINTENANCE_PHOTO', data: broken }),
      ).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' });
    }
    await expect(
      storeUpload(storage, { kind: 'MAINTENANCE_PHOTO', data: good }),
    ).resolves.toBeDefined();
  });
});
