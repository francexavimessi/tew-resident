import { captchaFailed, captchaUnavailable, type CaptchaVerifier } from './verifier';

/** The only token the fake accepts. */
export const FAKE_CAPTCHA_TOKEN = 'fake-captcha-token';

export interface FakeCaptcha extends CaptchaVerifier {
  readonly calls: readonly { token: string; ip: string; action: string }[];
  /** From now on answers as if Cloudflare did not (false: works again). */
  goDown(isDown?: boolean): void;
}

/** For tests only: decides here, without any request. Nothing in the app can select it. */
export function createFakeCaptcha(): FakeCaptcha {
  const calls: { token: string; ip: string; action: string }[] = [];
  let down = false;
  return {
    calls,
    goDown: (isDown = true) => {
      down = isDown;
    },
    verify(token, ip, action) {
      calls.push({ token, ip, action });
      if (down) return Promise.reject(captchaUnavailable());
      return token === FAKE_CAPTCHA_TOKEN ? Promise.resolve() : Promise.reject(captchaFailed());
    },
  };
}
