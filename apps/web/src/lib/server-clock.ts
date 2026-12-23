/**
 * The clock of the server, as this page knows it: a phone can be hours off. The page gets the time
 * with its data; the time that has gone by since then is measured here.
 */
let latest: { serverNow: number; offset: number } | null = null;

/**
 * What to add to `Date.now()`. A page that Back brings out of the router's cache has the old
 * `serverNow`: only a newer one counts, so the time in between is not lost.
 */
export function serverOffset(serverNow: number): number {
  if (!latest || serverNow > latest.serverNow) {
    latest = { serverNow, offset: serverNow - Date.now() };
  }
  return latest.offset;
}
