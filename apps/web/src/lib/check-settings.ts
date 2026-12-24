import { siteUrl } from './seo/site-url';
import { turnstileSiteKey } from './turnstile-site-key';

/**
 * Ends the server when a setting is missing or wrong, with a plain message, as the API does. An
 * error thrown in instrumentation.ts would leave it running and answering 500 to everything.
 */
export function checkSettings(): void {
  try {
    turnstileSiteKey();
    siteUrl();
  } catch (error) {
    console.error(`The web server cannot start: ${error instanceof Error ? error.message : ''}`);
    process.exit(1);
  }
}
