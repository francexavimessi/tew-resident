'use client';

import { CircleAlert } from 'lucide-react';

import type { ApiError } from '@/lib/api/error';
import { changePasswordHref, loginHref } from '@/lib/safe-next';

function waitText(seconds: number): string {
  const amount = seconds < 60 ? `${Math.ceil(seconds)} วินาที` : `${Math.ceil(seconds / 60)} นาที`;
  return `ลองใหม่ได้ในอีกประมาณ ${amount}`;
}

const here = () => window.location.pathname + window.location.search;

/** What to do about an error that the person can only solve on another page. */
function wayOut({ code }: ApiError) {
  if (code === 'UNAUTHENTICATED') {
    return {
      message: 'หมดเวลาการเข้าสู่ระบบ ข้อมูลยังไม่ถูกบันทึก',
      href: loginHref(here()),
      label: 'เข้าสู่ระบบอีกครั้ง',
    };
  }
  if (code === 'PASSWORD_CHANGE_REQUIRED') {
    return { href: changePasswordHref(here()), label: 'เปลี่ยนรหัสผ่าน' };
  }
  return null;
}

export interface FormErrorProps {
  error: ApiError | null;
  /** At the login form a 401 is a wrong password, not a session that has ended. */
  isLogin?: boolean;
}

/**
 * The error of a whole form (useApiForm focuses it) or of a button. Someone whose session ended in
 * the middle of their work gets a link, not a redirect: what they typed is still there to copy.
 */
export function FormError({ error, isLogin = false }: FormErrorProps) {
  if (!error) return null;
  const way = isLogin ? null : wayOut(error);
  return (
    <div
      role="alert"
      tabIndex={-1}
      data-slot="form-error"
      className="flex gap-2 rounded-xl border-2 border-cta bg-surface px-3 py-2.5 text-sm text-ink"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cta" />
      <div>
        <p className="font-semibold">{way?.message ?? error.message}</p>
        {error.retryAfter === undefined ? null : <p>{waitText(error.retryAfter)}</p>}
        {way ? (
          <a href={way.href} className="font-semibold text-primary underline underline-offset-4">
            {way.label}
          </a>
        ) : null}
      </div>
    </div>
  );
}
