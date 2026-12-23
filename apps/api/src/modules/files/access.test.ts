import { describe, expect, it } from 'vitest';

import type { FileKind } from '../../storage/uploads';
import { canOpenPrivateFile, type FileActor, refusedFile, resolveNobody } from './access';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const admin: FileActor = { kind: 'ACCOUNT', userId: OTHER, role: 'ADMIN' };
const owner: FileActor = { kind: 'ACCOUNT', userId: OWNER, role: 'RESIDENT' };
const otherResident: FileActor = { kind: 'ACCOUNT', userId: OTHER, role: 'RESIDENT' };

const booker: FileActor = {
  kind: 'BOOKER',
  booker: {
    sessionId: 'session',
    openedAt: new Date(),
    email: 'booker@example.test',
    scope: 'EMAIL',
    bookingId: null,
    visitId: null,
  },
};

describe('canOpenPrivateFile (AC-4, AC-22)', () => {
  it.each(['PAYMENT_SLIP', 'MAINTENANCE_PHOTO'] as const)(
    '%s: the owner and ADMIN may open it, another resident may not',
    (kind) => {
      const file = { kind, ownerUserId: OWNER };
      expect(canOpenPrivateFile(owner, file)).toBe(true);
      expect(canOpenPrivateFile(admin, file)).toBe(true);
      expect(canOpenPrivateFile(otherResident, file)).toBe(false);
    },
  );

  it('DEPOSIT_SLIP: ADMIN, and the booker of a booking with this slip', () => {
    const file = { kind: 'DEPOSIT_SLIP', ownerUserId: null } as const;
    for (const isBookersSlip of [true, false]) {
      expect(canOpenPrivateFile(admin, { ...file, isBookersSlip })).toBe(true);
      expect(canOpenPrivateFile(owner, { ...file, isBookersSlip })).toBe(false);
      expect(canOpenPrivateFile(booker, { ...file, isBookersSlip })).toBe(isBookersSlip);
    }
  });

  it('PAYMENT_QR: every account and every booker (AC-44)', () => {
    const file = { kind: 'PAYMENT_QR', ownerUserId: null } as const;
    for (const actor of [admin, owner, booker]) expect(canOpenPrivateFile(actor, file)).toBe(true);
  });

  it.each(['DEPOSIT_SLIP', 'PAYMENT_SLIP', 'MAINTENANCE_PHOTO', 'ROOM_PHOTO'] as const)(
    '%s: no booker may open it',
    (kind) => {
      expect(canOpenPrivateFile(booker, { kind, ownerUserId: null })).toBe(false);
      expect(canOpenPrivateFile(booker, { kind, ownerUserId: OWNER })).toBe(false);
    },
  );

  it.each([
    ['nobody', [], 'DEPOSIT_SLIP', 'UNAUTHENTICATED'],
    ['nobody', [], null, 'UNAUTHENTICATED'],
    ['a booker', [booker], 'DEPOSIT_SLIP', 'NOT_FOUND'],
    ['a booker', [booker], null, 'NOT_FOUND'],
    ['a booker', [booker], 'PAYMENT_SLIP', 'UNAUTHENTICATED'],
    ['a booker', [booker], 'MAINTENANCE_PHOTO', 'UNAUTHENTICATED'],
    ['a booker with an account', [booker, owner], 'PAYMENT_SLIP', 'NOT_FOUND'],
  ] as const)('%s %j refused %s: %s', (_who, actors, kind, code) => {
    expect(refusedFile(actors, kind).code).toBe(code);
  });

  it.each(['ROOM_PHOTO', 'DORM_IMAGE'] as const)(
    '%s is public and served by /media, never by /api/files',
    (kind) => {
      expect(canOpenPrivateFile(admin, { kind, ownerUserId: null })).toBe(false);
      expect(canOpenPrivateFile(owner, { kind, ownerUserId: OWNER })).toBe(false);
    },
  );
});

describe('canOpenPrivateFile with a kind that has no rule', () => {
  it.each(['LATER_KIND', 'constructor', '__proto__', ''])('%j is closed to everyone', (kind) => {
    const file = { kind: kind as FileKind, ownerUserId: OWNER };
    expect(canOpenPrivateFile(admin, file)).toBe(false);
    expect(canOpenPrivateFile(owner, file)).toBe(false);
  });
});

describe('resolveNobody', () => {
  it('finds nobody', async () => {
    expect(await resolveNobody({} as never, {} as never)).toEqual([]);
  });
});
