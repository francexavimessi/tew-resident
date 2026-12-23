/**
 * The two views of `/rooms` (AC-41, plan A5): photo cards and the floor plan. The view lives in
 * the URL (`?view=photos|plan`) so a shared link opens the same view.
 */
export const ROOMS_VIEWS = ['photos', 'plan'] as const;

export type RoomsView = (typeof ROOMS_VIEWS)[number];

/**
 * The view of `/rooms` without `view` in the URL. Photo cards until the owner answers Q7 (spec
 * "Default assumptions"); this constant is the only place to change it.
 */
export const DEFAULT_ROOMS_VIEW: RoomsView = 'photos';

const KNOWN: ReadonlySet<string> = new Set(ROOMS_VIEWS);

export function isRoomsView(value: unknown): value is RoomsView {
  return typeof value === 'string' && KNOWN.has(value);
}

/**
 * The view asked for by a `view` search parameter (a repeated parameter counts by its first
 * value). Anything missing or unknown gives DEFAULT_ROOMS_VIEW.
 */
export function parseRoomsView(value: string | readonly string[] | undefined): RoomsView {
  const first = typeof value === 'string' ? value : value?.[0];
  return isRoomsView(first) ? first : DEFAULT_ROOMS_VIEW;
}
