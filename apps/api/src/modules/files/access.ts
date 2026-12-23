import type { FastifyRequest } from 'fastify';

import type { userRole } from '../../db/schema/enums';
import type { FileKind } from '../../storage/uploads';

/**
 * Who may open a private file through `GET /api/files/:fileId` (plan A4: decided per kind, AC-4,
 * AC-22). Public pictures are served by `/media` and never here.
 */

/** The signed-in person asking for a file. */
export interface FileActor {
  userId: string;
  role: (typeof userRole.enumValues)[number];
}

/**
 * The seam between the files routes and authentication. P1 has no accounts or sessions, so the
 * default finds nobody and every request gets 401. T17 passes a resolver that reads the account
 * session; T22 adds booker sessions (DEPOSIT_SLIP) and T19 PAYMENT_QR rules below.
 */
export type ActorResolver = (request: FastifyRequest) => Promise<FileActor | null>;

export const resolveNoActor: ActorResolver = () => Promise.resolve(null);

export interface FileAccessSubject {
  kind: FileKind;
  ownerUserId: string | null;
}

type Rule = (actor: FileActor, file: FileAccessSubject) => boolean;

const isAdmin: Rule = (actor) => actor.role === 'ADMIN';
const ownerOrAdmin: Rule = (actor, file) =>
  actor.role === 'ADMIN' || (file.ownerUserId !== null && file.ownerUserId === actor.userId);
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
  // Closed to everyone else until T19 adds: signed-in residents and booker sessions (AC-44).
  PAYMENT_QR: isAdmin,
};

export function canOpenPrivateFile(actor: FileActor, file: FileAccessSubject): boolean {
  const rule = Object.hasOwn(RULES, file.kind) ? RULES[file.kind] : never;
  return rule(actor, file);
}
