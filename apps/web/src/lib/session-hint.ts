/**
 * A note in this browser that somebody signed in here. The session cookie is HttpOnly, so scripts
 * cannot see it; without the note, every page view of every visitor would have to ask the API. It
 * holds nothing about the person and proves nothing: it only decides whether UserMenu asks.
 */
const KEY = 'tr_signed_in';

/** Storage can be blocked; the menu then stays a login link, which leads signed-in people home. */
function tryStorage<T>(access: (storage: Storage) => T): T | undefined {
  try {
    return access(window.localStorage);
  } catch {
    return undefined;
  }
}

export const rememberSignIn = (): void => void tryStorage((storage) => storage.setItem(KEY, '1'));
export const forgetSignIn = (): void => void tryStorage((storage) => storage.removeItem(KEY));
export const mayBeSignedIn = (): boolean =>
  tryStorage((storage) => storage.getItem(KEY) !== null) ?? false;
