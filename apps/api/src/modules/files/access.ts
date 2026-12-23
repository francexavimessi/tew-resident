import type { UserRole } from '@tew-resident/shared/schemas/auth';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { DomainError } from '../../http/errors';
import type { FileKind } from '../../storage/uploads';
import type { Booker } from '../booker/session';

/**
 * Who may open a private file through `GET /api/files/:fileId` (plan A4: decided per kind, AC-4,
 * AC-22). Public pictures are served by `/media` and never here.
 */

/** Who asks for a file. One browser can be both at once: each session counts by itself. */
export type FileActor =
  { kind: 'ACCOUNT'; userId: string; role: UserRole } | { kind: 'BOOKER'; booker: Booker };

/**
 * The seam between the files routes and authentication: everyone this request comes from, or an
 * empty list. The app uses resolveSessions. The route has access FILE (http/guards.ts), so a
 * resolver may read the account session and the booker session.
 */
export type ActorResolver = (request: FastifyRequest, reply: FastifyReply) => Promise<FileActor[]>;

export const resolveNobody: ActorResolver = () => Promise.resolve([]);

/** The session, or null for "not signed in". Every other refusal goes on. */
async function orSignedOut<T>(session: Promise<T>): Promise<T | null> {
  try {
    return await session;
  } catch (error) {
    if (error instanceof DomainError && error.code === 'UNAUTHENTICATED') return null;
    throw error;
  }
}

/**
 * The account session and the booker session. Throws PASSWORD_CHANGE_REQUIRED for an account that
 * must change its password first, also when there is a booker session.
 */
export const resolveSessions: ActorResolver = async (request, reply) => {
  const { server } = request;
  const user = await orSignedOut(server.authenticate(request, reply));
  const booker = await orSignedOut(server.authenticateBooker(request, reply));
  return [
    ...(user ? [{ kind: 'ACCOUNT', userId: user.id, role: user.role } as const] : []),
    ...(booker ? [{ kind: 'BOOKER', booker } as const] : []),
  ];
};

export interface FileAccessSubject {
  kind: FileKind;
  ownerUserId: string | null;
}

type Rule = (actor: FileActor, file: FileAccessSubject) => boolean;

const isAdmin: Rule = (actor) => actor.kind === 'ACCOUNT' && actor.role === 'ADMIN';
const ownerOrAdmin: Rule = (actor, file) =>
  isAdmin(actor, file) ||
  (actor.kind === 'ACCOUNT' && file.ownerUserId !== null && file.ownerUserId === actor.userId);
const anyone: Rule = () => true;
const never: Rule = () => false;

/**
 * One rule per kind. The Record type makes a new enum value a compile error here until it has a
 * rule. A kind that is in the database but not here (an older release running against a newer
 * schema) is closed to everyone.
 */
const RULES: Record<FileKind, Rule> = {
  // Public: served by /media/:fileId/:size.
  ROOM_PHOTO: never,
  DORM_IMAGE: never,
  // A booker has no account. T22 adds: the booker session of the booking that has this slip.
  DEPOSIT_SLIP: isAdmin,
  PAYMENT_SLIP: ownerOrAdmin,
  MAINTENANCE_PHOTO: ownerOrAdmin,
  // Whoever has to pay: any account and any booker session, never a guest (AC-44).
  PAYMENT_QR: anyone,
};

export function canOpenPrivateFile(actor: FileActor, file: FileAccessSubject): boolean {
  const rule = Object.hasOwn(RULES, file.kind) ? RULES[file.kind] : never;
  return rule(actor, file);
}
