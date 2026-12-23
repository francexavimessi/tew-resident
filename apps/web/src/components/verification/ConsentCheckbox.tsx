'use client';

import { useId } from 'react';

import { FieldError } from '@/components/ui/field';

export interface ConsentCheckboxProps {
  /** What the dorm does with the data, after "ยินยอมให้หอพักใช้…": "เพื่อดำเนินการจองและติดต่อกลับ". */
  purpose: string;
  error?: string | undefined;
}

/**
 * Consent to use personal data (AC-48), sent as `consent=true`. Never ticked beforehand, nor
 * remembered. The notice opens in a new tab, so nothing typed is lost.
 */
export function ConsentCheckbox({ purpose, error }: ConsentCheckboxProps) {
  const id = useId();
  return (
    <div>
      <label className="flex min-h-11 items-start gap-3 py-1.5 text-sm text-ink">
        <input
          type="checkbox"
          name="consent"
          value="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="mt-0.5 size-6 shrink-0 accent-primary aria-invalid:outline-2 aria-invalid:outline-offset-2 aria-invalid:outline-cta"
        />
        <span>ยินยอมให้หอพักใช้ข้อมูลที่กรอก{purpose}</span>
      </label>
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      <a
        href="/privacy"
        target="_blank"
        rel="noopener"
        className="ml-9 inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
      >
        อ่านประกาศความเป็นส่วนตัว<span className="sr-only"> (เปิดในแท็บใหม่)</span>
      </a>
    </div>
  );
}
