import {
  dataEnvelope,
  publicRoomDetailSchema,
  publicRoomsSchema,
  type PublicRoomSuggestionsQuery,
  publicRoomSuggestionsSchema,
  publicRoomTypesSchema,
  publicSitemapSchema,
  publicSiteSchema,
} from '@tew-resident/shared/schemas/public';
import { visitSlotsSchema } from '@tew-resident/shared/schemas/visit-slots';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import type { z } from 'zod';

import { type RoomsFilters, roomsApiQuery } from '@/lib/rooms-search';
import { type SessionKind, sessionCookieName } from '@/lib/session-cookies';

import { readApiError } from './error';

/**
 * The API as Server Components call it (plan A4/A5). The web app never reads the database: every
 * page asks the API at API_INTERNAL_URL (`http://api:4000` in compose), on every request, with no
 * cache of any kind, so a room's status is never stale (AC-5, R12). The
 * visitor's request id goes along, and for a personal answer the one session cookie it needs;
 * nothing else from the browser does.
 */

/** Where `pnpm dev` runs the API. */
const DEV_API_URL = 'http://127.0.0.1:4000';
/** A hung API must not hang the page forever: the page shows its error state instead. */
const TIMEOUT_MS = 10_000;

export { ApiError, isNotFound } from './error';

/**
 * Base URL of the API for server-side calls. Required in production: a missing setting must fail
 * loudly rather than call a guessed address.
 */
export function apiBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const value = env.API_INTERNAL_URL;
  if (!value) {
    if (env.NODE_ENV === 'production') {
      throw new Error('API_INTERNAL_URL must be set in production, e.g. http://api:4000');
    }
    return DEV_API_URL;
  }
  if (!/^https?:\/\/[^/]/.test(value)) {
    throw new Error('API_INTERNAL_URL must be an http(s) URL, e.g. http://api:4000');
  }
  return value.replace(/\/+$/, '');
}

export interface ApiGetOptions {
  /**
   * The session a personal answer needs; its cookie then goes along. Left out, the API is asked as
   * a stranger, which is right for everything under /api/public: what a public page shows cannot
   * depend on who is looking.
   */
  session?: SessionKind;
}

/** GET `path` from the API and return its `data`, checked against the shared schema. */
export async function apiGet<Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  { session }: ApiGetOptions = {},
): Promise<z.output<Schema>> {
  // Reading the request headers also marks the page as dynamic: it is rendered per request.
  const requestId = (await headers()).get('x-request-id');
  const cookie = session ? (await cookies()).get(sessionCookieName(session)) : undefined;
  const forwarded = new Headers({ accept: 'application/json' });
  if (requestId) forwarded.set('x-request-id', requestId);
  if (cookie) forwarded.set('cookie', `${cookie.name}=${encodeURIComponent(cookie.value)}`);

  const response = await fetch(`${apiBaseUrl()}${path}`, {
    headers: forwarded,
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw readApiError(response.status, body);
  // The cast only names the type zod cannot infer for a generic schema; parse() did the checking.
  const envelope = dataEnvelope(schema).parse(body) as { data: z.output<Schema> };
  return envelope.data;
}

// cache(): one call per request even when the layout and the page both need the same data.

/** GET /api/public/site: the dorm profile. */
export const getSite = cache(() => apiGet('/api/public/site', publicSiteSchema));

/** GET /api/public/room-types: for the type filter. */
export const getRoomTypes = cache(() => apiGet('/api/public/room-types', publicRoomTypesSchema));

/** GET /api/public/rooms with the `/rooms` filters. Throws ApiError 400 for a bad filter. */
export function getRooms(filters: RoomsFilters) {
  const query = roomsApiQuery(filters);
  return apiGet(`/api/public/rooms${query ? `?${query}` : ''}`, publicRoomsSchema);
}

/** GET /api/public/room-suggestions: available rooms only, those of `type` first. */
export function getRoomSuggestions({ limit, exclude, type }: Partial<PublicRoomSuggestionsQuery>) {
  const params = new URLSearchParams();
  if (limit !== undefined) params.set('limit', String(limit));
  if (exclude) params.set('exclude', exclude);
  if (type) params.set('type', type);
  const query = params.toString();
  return apiGet(
    `/api/public/room-suggestions${query ? `?${query}` : ''}`,
    publicRoomSuggestionsSchema,
  );
}

/** GET /api/public/rooms/:roomNumber. Throws ApiError 404 for an unknown or archived room. */
export const getRoom = cache((roomNumber: string) =>
  apiGet(`/api/public/rooms/${encodeURIComponent(roomNumber)}`, publicRoomDetailSchema),
);

/** GET /api/public/visit-slots: every slot on offer, full ones too. None while viewings are off. */
export const getVisitSlots = async () =>
  (await apiGet('/api/public/visit-slots', visitSlotsSchema)).slots;

/** GET /api/public/sitemap: every live room with the time its page last changed. */
export function getSitemap() {
  return apiGet('/api/public/sitemap', publicSitemapSchema);
}
