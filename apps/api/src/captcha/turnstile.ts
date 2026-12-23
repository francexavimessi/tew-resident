import type { Logger } from 'pino';
import { z } from 'zod';

import { captchaFailed, captchaUnavailable, type CaptchaVerifier } from './verifier';

/** https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ */
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export const TURNSTILE_TIMEOUT_MS = 5_000;

/** Cloudflare's test key whose answer is always "yes". Public, not a secret. */
export const ALWAYS_PASSES_TEST_SECRET = '1x0000000000000000000000000000000AA';

/** Cloudflare's test keys, with a fixed answer for any token: they protect nothing. */
export const isTestSecret = (secret: string): boolean => /^[123]x0000/.test(secret);

const answerSchema = z.object({
  success: z.boolean(),
  hostname: z.string().optional(),
  action: z.string().optional(),
  'error-codes': z.array(z.string()).optional(),
});

/** Codes that are about our request or their server, not about the visitor. */
const NOT_THE_VISITOR = new Set([
  'missing-input-secret',
  'invalid-input-secret',
  'bad-request',
  'internal-error',
]);

export interface TurnstileOptions {
  /** TURNSTILE_SECRET_KEY */
  secret: string;
  /** Of PUBLIC_SITE_URL: a token solved on another site does not count. */
  hostname: string;
  log: Pick<Logger, 'info' | 'warn'>;
  /** For tests. */
  url?: string;
  timeoutMs?: number;
}

/** Asks Cloudflare once per token; the visitor tries again, not this. */
export function createTurnstile({
  secret,
  hostname,
  log,
  url = SITEVERIFY_URL,
  timeoutMs = TURNSTILE_TIMEOUT_MS,
}: TurnstileOptions): CaptchaVerifier {
  async function ask(token: string, ip: string) {
    let reason = 'no answer';
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secret, response: token, remoteip: ip }),
        redirect: 'error',
        // Covers the body of the answer too.
        signal: AbortSignal.timeout(timeoutMs),
      });
      reason = `unreadable answer, HTTP ${response.status}`;
      const answer = answerSchema.parse(await response.json());
      const errors = answer['error-codes'] ?? [];
      const ours = errors.filter((code) => NOT_THE_VISITOR.has(code));
      if (ours.length === 0 && (response.ok || !answer.success)) return answer;
      reason = ours.join(', ') || `HTTP ${response.status}`;
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') reason = 'timeout';
    }
    log.warn({ reason }, 'Turnstile could not verify a request');
    throw captchaUnavailable();
  }

  return {
    async verify(token, ip, action) {
      if (token === '') throw captchaFailed();
      const answer = await ask(token, ip);
      // The answers of test keys have a made-up hostname and no action.
      const isOurs =
        isTestSecret(secret) || (answer.hostname === hostname && answer.action === action);
      if (answer.success && isOurs) return;
      log.info(
        { reason: answer.success ? 'solved for another site or form' : 'refused' },
        'captcha failed',
      );
      throw captchaFailed();
    },
  };
}
