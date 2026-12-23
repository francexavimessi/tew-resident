import { isRoomsView, parseRoomsView, type RoomsView } from '@tew-resident/shared/rooms-view';

/**
 * The `/rooms` URL (plan A5): `?view=photos|plan&floor=&type=&min=&max=&available=1`. The filters
 * have the same names as the query of GET /api/public/rooms, prices in whole baht. Values are kept
 * as typed: the API validates them and answers in Thai, which the page shows next to the field.
 */
export const ROOMS_FILTER_KEYS = ['floor', 'type', 'min', 'max', 'available'] as const;

export type RoomsFilterKey = (typeof ROOMS_FILTER_KEYS)[number];

export type RoomsFilters = Partial<Record<RoomsFilterKey, string>>;

export type SearchParams = Record<string, string | string[] | undefined>;

export interface RoomsSearch {
  /** The view to show. */
  view: RoomsView;
  /** The view named in the URL, if it is a known one; links that change a filter keep it. */
  requestedView: RoomsView | null;
  /** Non-empty filter values. */
  filters: RoomsFilters;
}

function first(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : value?.[0];
}

export function readRoomsSearch(params: SearchParams): RoomsSearch {
  const filters: RoomsFilters = {};
  for (const key of ROOMS_FILTER_KEYS) {
    const value = first(params[key]);
    if (value) filters[key] = value;
  }
  const view = first(params.view);
  return {
    view: parseRoomsView(view),
    requestedView: isRoomsView(view) ? view : null,
    filters,
  };
}

function filterParams(filters: RoomsFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of ROOMS_FILTER_KEYS) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  return params;
}

/** A `/rooms` link: the view (if any) first, then the filters in a fixed order. */
export function roomsHref(filters: RoomsFilters, view?: RoomsView | null): string {
  const params = new URLSearchParams(view ? { view } : {});
  for (const [key, value] of filterParams(filters)) params.set(key, value);
  const query = params.toString();
  return query ? `/rooms?${query}` : '/rooms';
}

/** The query string for GET /api/public/rooms. */
export function roomsApiQuery(filters: RoomsFilters): string {
  return filterParams(filters).toString();
}

/** The `floor` filter as a number, or null when unset or not a number. */
export function selectedFloor(filters: RoomsFilters): number | null {
  return filters.floor !== undefined && /^-?\d+$/.test(filters.floor)
    ? Number(filters.floor)
    : null;
}

/** Whether a filter other than the floor narrows the rooms shown. */
export function isFiltered(filters: RoomsFilters): boolean {
  return Boolean(filters.type || filters.min || filters.max || filters.available);
}

/** What a floor with no rooms to show says (spec §7, T7). */
export function emptyFloorText(filters: RoomsFilters): string {
  if (filters.type || filters.min || filters.max) return 'ไม่มีห้องที่ตรงกับตัวกรองในชั้นนี้';
  if (filters.available) return 'ยังไม่มีห้องว่างในชั้นนี้';
  return 'ยังไม่มีห้องในชั้นนี้';
}
