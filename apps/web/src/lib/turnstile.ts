/**
 * Cloudflare Turnstile in the browser, rendered explicitly:
 * https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
 *
 * The script must come from Cloudflare itself; a copy of it stops working when they change it. A
 * Content-Security-Policy has to allow https://challenges.cloudflare.com in script-src and
 * frame-src (T34).
 */

/** The options of `turnstile.render` that this site uses. */
export interface TurnstileOptions {
  sitekey: string;
  action: string;
  language: 'th';
  /** Shows nothing unless Cloudflare wants the visitor to press something. */
  appearance: 'interaction-only';
  size: 'flexible' | 'compact';
  /** The token goes into our own request, not into a hidden field. */
  'response-field': false;
  callback: (token: string) => void;
  'expired-callback': () => void;
  'timeout-callback': () => void;
  'before-interactive-callback': () => void;
  'after-interactive-callback': () => void;
  'unsupported-callback': () => void;
  /** True: we have shown it. Turnstile goes on trying by itself. */
  'error-callback': () => boolean;
}

export interface TurnstileApi {
  /** Undefined when it could not be rendered. */
  render: (container: HTMLElement, options: TurnstileOptions) => string | undefined;
  /** Throws the token away and starts again: a token works once. */
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** After this the visitor is told that it does not work; they can try again. */
export const LOAD_TIMEOUT_MS = 20_000;

let loading: Promise<TurnstileApi> | null = null;

function load(): Promise<TurnstileApi> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      loading = null;
      reject(new Error('the Turnstile script did not load'));
    };
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    script.src = SCRIPT_URL;
    script.async = true;
    script.addEventListener('error', fail);
    script.addEventListener('load', () => {
      if (!window.turnstile) return fail();
      clearTimeout(timer);
      resolve(window.turnstile);
    });
    document.head.append(script);
  });
}

/** Loads the script once per page. Rejects when it is blocked or too slow; call again to retry. */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= load();
  return loading;
}
