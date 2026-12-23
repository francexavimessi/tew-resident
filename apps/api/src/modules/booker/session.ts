import { and, eq, gt, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';

import type { Queryable, Transaction } from '../../db/client';
import { bookerSessions } from '../../db/schema';
import { sessionCookie } from '../../http/session-cookie';
import { createToken, hashToken, isToken } from '../../security/tokens';

/**
 * Sessions of bookers, who have no account (plan A1). They have their own table and cookie and
 * know nothing of account sessions.
 *
 *   EMAIL  2 hours, after a code or link proved the email: every booking and visit of that email
 *   ITEM   24 hours, from a manage link: that one booking or visit (R15)
 *
 * Neither is extended by use. The database decides when a session ends.
 */
const LIFETIME_HOURS = { EMAIL: 2, ITEM: 24 } as const;

export type BookerScope = keyof typeof LIFETIME_HOURS;

/** One booking or one visit. */
export type BookerItem = { bookingId: string } | { visitId: string };

/** What a new session is for. The scope is spelled out, so a lost item id never widens it. */
export type BookerGrant =
  { scope: 'EMAIL'; email: string } | ({ scope: 'ITEM'; email: string } & BookerItem);

export interface NewBookerSession {
  /** For the cookie, once the transaction has committed. Never store or log it. */
  token: string;
  scope: BookerScope;
}

/** Who holds a booker session. ITEM scope has exactly one of the two ids, EMAIL scope neither. */
export interface Booker {
  sessionId: string;
  /** With EMAIL scope this is when the email was proven. */
  openedAt: Date;
  email: string;
  scope: BookerScope;
  bookingId: string | null;
  visitId: string | null;
}

const cookie = sessionCookie('tr_booker');

const forItem = (item: BookerItem) =>
  'bookingId' in item
    ? eq(bookerSessions.bookingId, item.bookingId)
    : eq(bookerSessions.visitId, item.visitId);

/** Always a new token. `booker_sessions_scope_ck` refuses an ITEM session without its item. */
export async function openBookerSession(
  tx: Transaction,
  grant: BookerGrant,
): Promise<NewBookerSession> {
  const { token, hash } = createToken();
  await tx.insert(bookerSessions).values({
    id: hash,
    email: grant.email,
    scope: grant.scope,
    bookingId: 'bookingId' in grant ? grant.bookingId : null,
    visitId: 'visitId' in grant ? grant.visitId : null,
    expiresAt: sql`now() + make_interval(hours => ${LIFETIME_HOURS[grant.scope]})`,
  });
  return { token, scope: grant.scope };
}

/** Null when there is no such session or it has expired. */
export async function loadBookerSession(db: Queryable, token: string): Promise<Booker | null> {
  if (!isToken(token)) return null;
  const [booker] = await db
    .select({
      sessionId: bookerSessions.id,
      openedAt: bookerSessions.createdAt,
      email: bookerSessions.email,
      scope: bookerSessions.scope,
      bookingId: bookerSessions.bookingId,
      visitId: bookerSessions.visitId,
    })
    .from(bookerSessions)
    .where(and(eq(bookerSessions.id, hashToken(token)), gt(bookerSessions.expiresAt, sql`now()`)));
  return booker ?? null;
}

export async function revokeBookerSession(db: Queryable, sessionId: string): Promise<void> {
  await db.delete(bookerSessions).where(eq(bookerSessions.id, sessionId));
}

/** Ends the ITEM sessions of one booking or visit. EMAIL sessions that also see it go on. */
export async function revokeBookerSessionsOf(db: Queryable, item: BookerItem): Promise<void> {
  await db.delete(bookerSessions).where(forItem(item));
}

/** Call it after the transaction of `openBookerSession` has committed. */
export function setBookerCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  { token, scope }: NewBookerSession,
): void {
  cookie.set(request, reply, token, LIFETIME_HOURS[scope] * 60 * 60);
}

export const clearBookerCookie = cookie.clear;
export const readBookerToken = cookie.read;
