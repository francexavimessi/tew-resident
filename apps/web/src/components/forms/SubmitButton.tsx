'use client';

import type { ComponentProps } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import type { ApiForm } from './use-api-form';

export interface SubmitButtonProps extends Omit<ComponentProps<typeof Button>, 'type' | 'form'> {
  form: Pick<ApiForm, 'isReady' | 'isSending'>;
  /** Shown and read out while the form is being sent. */
  sendingLabel: string;
}

/**
 * The submit button of a useApiForm form. Disabled until JavaScript runs, which also stops Enter in
 * a field; without JavaScript the page says that it is needed. While sending it only looks
 * disabled: really disabling it would drop the keyboard focus.
 */
export function SubmitButton({
  form: { isReady, isSending },
  sendingLabel,
  className,
  children,
  ...props
}: SubmitButtonProps) {
  return (
    <div>
      <Button
        type="submit"
        size="lg"
        disabled={!isReady}
        aria-disabled={isSending || undefined}
        className={cn('w-full aria-disabled:cursor-default aria-disabled:opacity-60', className)}
        {...props}
      >
        {isSending ? sendingLabel : children}
      </Button>
      <span role="status" className="sr-only">
        {isSending ? sendingLabel : null}
      </span>
      <noscript>
        <p className="mt-2 text-sm font-semibold text-ink">
          หน้านี้ต้องใช้ JavaScript กรุณาเปิด JavaScript ในเบราว์เซอร์แล้วโหลดหน้าใหม่
        </p>
      </noscript>
    </div>
  );
}
