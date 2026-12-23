import type { Me, UserRole } from '@tew-resident/shared/schemas/auth';
import { and, eq, gt, ne, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';

import type { Queryable, Transaction } from '../../db/client';
import { rooms, sessions, tenancies, users } from '../../db/schema';
import { createToken, hashToken } from '../../security/tokens';

/**
 * Sessions of RESIDENT and ADMIN accounts (plan A1). This module does not care how a person proved
 * who they are: a password, an emailed link, or LINE Login later all end in `openSession`.
 *
 *   ADMIN     12 hours from login, never extended
 *   RESIDENT  30 days from the last use
 *
 * The database decides when a session ends. "Last use" is only as exact as RENEW_AFTER_MINUTES, so
 * a session is written to at most once an hour instead of on every request.
 */
const LIFETIME_HOURS: Record<UserRole, number> = { ADMIN: 12, RESIDENT: 30 * 24 };
export const RENEW_AFTER_MINUTES = 60;

const DAY_SECONDS = 24 * 60 * 60;
/**
 * How long the browser keeps the cookie. A resident's session is mostly renewed by pages the web
 * server renders, and those cannot send the browser a new cookie, so the cookie gets the longest
 * life browsers allow and the session in the database ends it.
 */
const COOKIE_SECONDS: Record<UserRole, number> = {
  ADMIN: LIFETIME_HOURS.ADMIN * 60 * 60,
  RESIDENT: 400 * DAY_SECONDS,
};

/** Browsers accept a `__Host-` cookie only over https, from this exact host, with `Path=/`. */
const SECURE_COOKIE = '__Host-tr_session';
/** Over http, which is this machine only: browsers refuse Secure cookies there. */
const LOCAL_COOKIE = 'tr_session';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_USER_AGENT_LENGTH = 255;

/** Where a request comes from, kept with the session. */
export interface Client {
  ip: string;
  userAgent?: string | undefined;
}

export interface NewSession {
  /** For the cookie, once the transaction has committed. Never store or log it. */
  token: string;
  role: UserRole;
}

/** The signed-in person, as the database has them now. */
export interface SessionUser extends Me {
  sessionId: string;
}

const expiresAt = (role: UserRole) => sql`now() + make_interval(hours => ${LIFETIME_HOURS[role]})`;

/** Always a new token: a login never continues a session the browser brought along. */
export async function openSession(
  tx: Transaction,
  user: { id: string; role: UserRole },
  client: Client,
): Promise<NewSession> {
  const { token, hash } = createToken();
  await tx.insert(sessions).values({
    id: hash,
    userId: user.id,
    expiresAt: expiresAt(user.role),
    ip: client.ip,
    userAgent: client.userAgent?.slice(0, MAX_USER_AGENT_LENGTH) ?? null,
  });
  return { token, role: user.role };
}

/**
 * Who this token belongs to, with their role, account and tenancy as they are now. Null when the
 * session does not exist, has ended, or the account is closed. Renews the session when it is due.
 */
export async function loadSession(db: Queryable, token: string): Promise<SessionUser | null> {
  if (!TOKEN.test(token)) return null;
  const sessionId = hashToken(token);
  const [row] = await db
    .select({
      id: users.id,
      fullName: users.fullName,
      email: users.email,
      phone: users.phone,
      role: users.role,
      mustChangePassword: users.mustChangePassword,
      roomNumber: rooms.number,
      startDate: tenancies.startDate,
      isRenewalDue: sql<boolean>`
        ${sessions.lastSeenAt} < now() - make_interval(mins => ${RENEW_AFTER_MINUTES})`,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(tenancies, and(eq(tenancies.userId, users.id), eq(tenancies.status, 'ACTIVE')))
    .leftJoin(rooms, eq(rooms.id, tenancies.roomId))
    .where(
      and(eq(sessions.id, sessionId), gt(sessions.expiresAt, sql`now()`), eq(users.isActive, true)),
    );
  if (!row) return null;

  const { roomNumber, startDate, isRenewalDue, ...account } = row;
  if (isRenewalDue) await renewSession(db, sessionId, account.role);
  const isCurrentResident = account.role === 'RESIDENT' && roomNumber !== null;
  return {
    ...account,
    sessionId,
    isCurrentResident,
    residence: isCurrentResident && startDate !== null ? { roomNumber, startDate } : null,
  };
}

/** Requests that arrive together all see that renewal is due; only the first of them writes. */
async function renewSession(db: Queryable, sessionId: string, role: UserRole): Promise<void> {
  await db
    .update(sessions)
    .set({
      lastSeenAt: sql`now()`,
      ...(role === 'RESIDENT' ? { expiresAt: expiresAt(role) } : {}),
    })
    .where(
      and(
        eq(sessions.id, sessionId),
        gt(sessions.expiresAt, sql`now()`),
        sql`${sessions.lastSeenAt} < now() - make_interval(mins => ${RENEW_AFTER_MINUTES})`,
      ),
    );
}

export async function revokeSession(db: Queryable, sessionId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

/** Signs a person out everywhere, or everywhere but in one session. */
export async function revokeUserSessions(
  db: Queryable,
  userId: string,
  { except }: { except?: string } = {},
): Promise<void> {
  await db
    .delete(sessions)
    .where(
      and(eq(sessions.userId, userId), except === undefined ? undefined : ne(sessions.id, except)),
    );
}

/** `request.protocol` believes X-Forwarded-Proto only from TRUSTED_PROXIES. */
function cookieFor(request: FastifyRequest) {
  const secure = request.protocol === 'https';
  return {
    name: secure ? SECURE_COOKIE : LOCAL_COOKIE,
    options: { path: '/', httpOnly: true, sameSite: 'lax', secure } as const,
  };
}

/** Call it after the transaction of `openSession` has committed. */
export function setSessionCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  { token, role }: NewSession,
): void {
  const { name, options } = cookieFor(request);
  reply.setCookie(name, token, { ...options, maxAge: COOKIE_SECONDS[role] });
}

export function clearSessionCookie(request: FastifyRequest, reply: FastifyReply): void {
  const { name, options } = cookieFor(request);
  reply.clearCookie(name, options);
}

/**
 * The token a request carries. The web server passes the visitor's cookie on over the internal
 * http network, so the `__Host-` name counts on http too: only an https page can have set it. The
 * plain name never counts on https, where a sibling domain could have planted it.
 */
export function readSessionToken(request: FastifyRequest): string | null {
  const local = request.protocol === 'https' ? undefined : request.cookies[LOCAL_COOKIE];
  return request.cookies[SECURE_COOKIE] ?? local ?? null;
}
