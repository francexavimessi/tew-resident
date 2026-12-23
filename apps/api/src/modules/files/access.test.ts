import { describe, expect, it } from 'vitest';

import type { FileKind } from '../../storage/uploads';
import { canOpenPrivateFile, type FileActor, resolveNoActor } from './access';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const admin: FileActor = { userId: OTHER, role: 'ADMIN' };
const owner: FileActor = { userId: OWNER, role: 'RESIDENT' };
const otherResident: FileActor = { userId: OTHER, role: 'RESIDENT' };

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

  it('DEPOSIT_SLIP: only ADMIN in P1 (the booker session rule comes with T22)', () => {
    const file = { kind: 'DEPOSIT_SLIP', ownerUserId: null } as const;
    expect(canOpenPrivateFile(admin, file)).toBe(true);
    expect(canOpenPrivateFile(owner, file)).toBe(false);
  });

  it('PAYMENT_QR: only ADMIN until T19 adds residents and booker sessions', () => {
    const file = { kind: 'PAYMENT_QR', ownerUserId: null } as const;
    expect(canOpenPrivateFile(admin, file)).toBe(true);
    expect(canOpenPrivateFile(owner, file)).toBe(false);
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

describe('resolveNoActor', () => {
  it('finds nobody: P1 has no accounts or sessions', async () => {
    expect(await resolveNoActor({} as never)).toBeNull();
  });
});
