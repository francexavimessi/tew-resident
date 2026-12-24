'use client';

import type { TurnstileAction } from '@tew-resident/shared/schemas/verification';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { Button } from '@/components/ui/button';
import type { DormContact } from '@/lib/contact';
import { loadTurnstile, type TurnstileApi } from '@/lib/turnstile';

export type CaptchaStatus =
  /** Loading the script, or checking the visitor. Usually a second or two. */
  | 'checking'
  /** Cloudflare wants the visitor to press something. */
  | 'interactive'
  | 'passed'
  /** Blocked, no connection, or an error. Turnstile may still recover by itself. */
  | 'failed'
  | 'unsupported';

export interface Captcha {
  /** Goes into one request, as `turnstileToken`. Null: the form cannot be sent yet. */
  token: string | null;
  status: CaptchaStatus;
  /** Call it after every request that carried the token: it works once. */
  reset: () => void;
  /** Starts the widget anew after `failed`. */
  retry: () => void;
  /** Ref of the element the widget is rendered in. */
  attach: (container: HTMLElement | null) => void;
}

interface State {
  status: CaptchaStatus;
  token: string | null;
}
const CHECKING: State = { status: 'checking', token: null };

/** The narrowest place the `flexible` widget fits in. */
const FLEXIBLE_WIDTH = 300;
const SLOW_AFTER_MS = 10_000;

/**
 * Cloudflare Turnstile for one form (AC-50). Pass the result to TurnstileWidget, and keep the
 * submit button disabled while `token` is null. An expired token (5 minutes) is replaced by itself,
 * and a check that the network interrupted starts anew when it is back (AC-57).
 */
export function useTurnstile(siteKey: string, action: TurnstileAction): Captcha {
  const [container, attach] = useState<HTMLElement | null>(null);
  const [state, setState] = useState(CHECKING);
  const [attempt, setAttempt] = useState(0);
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null);

  useEffect(() => {
    if (!container) return;
    let isGone = false;
    const show = (status: CaptchaStatus, token: string | null = null) => {
      if (!isGone) setState({ status, token });
    };
    loadTurnstile().then(
      (api) => {
        if (isGone) return;
        const id = api.render(container, {
          sitekey: siteKey,
          action,
          language: 'th',
          appearance: 'interaction-only',
          size: container.clientWidth >= FLEXIBLE_WIDTH ? 'flexible' : 'compact',
          'response-field': false,
          callback: (token) => show('passed', token),
          'expired-callback': () => show('checking'),
          'timeout-callback': () => show('checking'),
          'before-interactive-callback': () => show('interactive'),
          'after-interactive-callback': () => show('checking'),
          'unsupported-callback': () => show('unsupported'),
          'error-callback': () => {
            show('failed');
            return true;
          },
        });
        if (id === undefined) show('failed');
        else widget.current = { api, id };
      },
      () => show('failed'),
    );
    return () => {
      isGone = true;
      widget.current?.api.remove(widget.current.id);
      widget.current = null;
    };
  }, [container, siteKey, action, attempt]);

  const reset = useCallback(() => {
    setState(CHECKING);
    widget.current?.api.reset(widget.current.id);
  }, []);
  const retry = useCallback(() => {
    setState(CHECKING);
    setAttempt((count) => count + 1);
  }, []);

  // Without a network Turnstile waits for a long time before it tries again, or gives up.
  const { status } = state;
  useEffect(() => {
    if (status === 'passed' || status === 'unsupported') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [status, retry]);
  return { ...state, reset, retry, attach };
}

/** Says so when it takes long, so that a button that stays disabled is no riddle. */
function Checking() {
  const [isSlow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return isSlow
    ? 'กำลังตรวจสอบความปลอดภัย ใช้เวลานานกว่าปกติ ถ้าอินเทอร์เน็ตช้า กรุณารอสักครู่'
    : 'กำลังตรวจสอบความปลอดภัย… ปุ่มจะกดได้เมื่อเสร็จ';
}

/**
 * Where the widget appears, above the submit button, with what the visitor should know: usually
 * nothing more than a line of text for a second.
 */
export function TurnstileWidget({ captcha, contact }: { captcha: Captcha; contact: DormContact }) {
  const { status, attach, retry } = captcha;
  const hasFailed = status === 'failed' || status === 'unsupported';
  return (
    <div>
      <p role="status" className="min-h-5 text-sm text-ink-muted">
        {status === 'checking' ? <Checking /> : null}
        {status === 'interactive' ? 'กดช่องด้านล่างเพื่อยืนยันว่าคุณไม่ใช่โปรแกรมอัตโนมัติ' : null}
        {status === 'passed' ? 'ตรวจสอบความปลอดภัยแล้ว' : null}
      </p>
      <div ref={attach} />
      {hasFailed ? (
        <div
          role="alert"
          className="mt-1 space-y-2 rounded-xl border-2 border-cta px-3 py-2.5 text-sm"
        >
          <p className="font-semibold text-ink">ตรวจสอบความปลอดภัยไม่สำเร็จ จึงยังส่งไม่ได้</p>
          <p className="text-ink">
            {status === 'unsupported'
              ? 'เบราว์เซอร์นี้ใช้ไม่ได้ กรุณาอัปเดต หรือเปิดหน้านี้ใน Chrome หรือ Safari'
              : 'ตรวจอินเทอร์เน็ต ปิดตัวบล็อกโฆษณาหรือ VPN แล้วลองอีกครั้ง ข้อมูลที่กรอกยังอยู่ หรือติดต่อหอพักโดยตรง'}
          </p>
          <Button type="button" variant="secondary" onClick={retry}>
            ลองตรวจสอบอีกครั้ง
          </Button>
          <ContactButtons {...contact} />
        </div>
      ) : null}
    </div>
  );
}
