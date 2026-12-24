'use client';

import { CircleAlert } from 'lucide-react';

import { ContactButtons } from '@/components/contact/ContactButtons';
import type { ApiError } from '@/lib/api/error';
import type { DormContact } from '@/lib/contact';
import { changePasswordHref, loginHref } from '@/lib/safe-next';
import { waitText } from '@/lib/wait-text';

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

/** From here on a wait is so long that calling the dorm is the better way. */
const LONG_WAIT_SECONDS = 10 * 60;

/** Without its "please wait a moment": the line below says how long. */
const reasonOf = (message: string) => message.replace(/ กรุณา(?:รอสักครู่|ลองใหม่).*$/, '');

export interface FormErrorProps {
  error: ApiError | null;
  /** At the login form a 401 is a wrong password, not a session that has ended. */
  isLogin?: boolean;
  /** Shown when the wait is long. For the forms of guests, who can do nothing else. */
  contact?: DormContact | undefined;
}

/**
 * The error of a whole form (useApiForm focuses it) or of a button. Someone whose session ended in
 * the middle of their work gets a link, not a redirect: what they typed is still there to copy.
 */
export function FormError({ error, isLogin = false, contact }: FormErrorProps) {
  if (!error) return null;
  const { message, retryAfter } = error;
  const hasWays = contact && (contact.phone || contact.lineUrl);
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
        <p className="font-semibold">
          {way?.message ?? (retryAfter === undefined ? message : reasonOf(message))}
        </p>
        {retryAfter === undefined ? null : <p>ลองใหม่ได้ในอีกประมาณ {waitText(retryAfter)}</p>}
        {hasWays && retryAfter !== undefined && retryAfter >= LONG_WAIT_SECONDS ? (
          <>
            <p className="mt-1 mb-2">ไม่อยากรอ ติดต่อหอพักได้เลย</p>
            <ContactButtons {...contact} />
          </>
        ) : null}
        {way ? (
          <a href={way.href} className="font-semibold text-primary underline underline-offset-4">
            {way.label}
          </a>
        ) : null}
      </div>
    </div>
  );
}
