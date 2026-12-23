/**
 * The page to go back to after signing in, `?next=`. It comes from the address bar, so anybody can
 * write a link with it: only a path to a page of this site is followed.
 */

const MAX_LENGTH = 2000;
/** Never a real host: only there to resolve paths the way a browser does. */
const HERE = 'http://here.invalid';

/** Signing in would lead straight back to signing in. */
const SIGNED_OUT_PAGES = ['/login', '/forgot-password', '/reset-password', '/set-password'];
/** Served by the API: data and pictures, not pages. */
const NOT_PAGES = ['/api', '/media'];

const isUnder = (path: string, roots: readonly string[]) =>
  roots.some((root) => path === root || path.startsWith(`${root}/`));

/** `path` with every layer of percent encoding removed, or null when it is malformed. */
function fullyDecoded(path: string): string | null {
  let current = path;
  try {
    // Nobody writes three layers by accident.
    for (let layer = 0; layer < 3; layer += 1) {
      const decoded = decodeURIComponent(current);
      if (decoded === current) return current;
      current = decoded;
    }
  } catch {
    return null;
  }
  return null;
}

/** Browsers read `\` as `/` and drop tabs and line breaks, so both can hide a second slash. */
const isPlainPath = (path: string) => /^\/(?!\/)[^\\\p{Cc}]*$/u.test(path);

/** `value` when it is a path to a page of this site, in its normal form; otherwise `fallback`. */
export function safeNext(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string' || value.length > MAX_LENGTH || !isPlainPath(value)) {
    return fallback;
  }
  if (!URL.canParse(value, HERE)) return fallback;
  const url = new URL(value, HERE);
  // Checked again after `..` and `.` are gone: they can leave two slashes at the start.
  const page = url.origin === HERE ? fullyDecoded(url.pathname) : null;
  if (page === null || !isPlainPath(page) || isUnder(page, [...SIGNED_OUT_PAGES, ...NOT_PAGES])) {
    return fallback;
  }
  return url.pathname + url.search + url.hash;
}

function withNext(page: string, next: string): string {
  // `/` may stand in a query as it is, and people can read the address then.
  return next ? `${page}?next=${encodeURIComponent(next).replaceAll('%2F', '/')}` : page;
}

/** The login page, coming back to `next` afterwards. An unsafe `next` is left out. */
export function loginHref(next?: string | null): string {
  return withNext('/login', safeNext(next, ''));
}

/** Where a temporary password is changed, going on to `next` afterwards. */
export function changePasswordHref(next?: string | null): string {
  return withNext('/change-password', nextAfterPassword(next));
}

/** `next` for the page that changes the password: that page itself would be a loop. */
export function nextAfterPassword(next: unknown): string {
  const page = safeNext(next, '');
  return /^\/change-password(?:[/?#]|$)/.test(page) ? '' : page;
}
