'use client';

import type { ReactNode } from 'react';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import type { ApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';

import { AdminDialogTitle, useCloseGuard } from './AdminDialog';

export interface StepFormProps {
  form: ApiForm;
  title: string;
  submitLabel: string;
  /** "กลับ", to the step before, but not while it is being sent; left out when there is none. */
  onBack?: (() => void) | undefined;
  /** What will happen, and the fields. */
  children: ReactNode;
}

/**
 * A form as one step of an AdminDialog. While it is being sent the dialog asks before it closes:
 * an answer that nobody sees could be that it did not work.
 */
export function StepForm({ form, title, submitLabel, onBack, children }: StepFormProps) {
  useCloseGuard(form.isSending ? 'กำลังบันทึกอยู่ ถ้าปิดตอนนี้อาจไม่เห็นว่าสำเร็จหรือไม่' : null);
  return (
    <form {...form.props} className="space-y-4">
      <AdminDialogTitle>{title}</AdminDialogTitle>
      <FormError error={form.error} />
      {children}
      <SubmitButton form={form} sendingLabel="กำลังบันทึก…">
        {submitLabel}
      </SubmitButton>
      {onBack ? (
        <Button
          type="button"
          variant="ghost"
          aria-disabled={form.isSending || undefined}
          className="w-full aria-disabled:cursor-default aria-disabled:opacity-60"
          // The step before still shows the item as it was: nothing to act on now.
          onClick={() => {
            if (!form.isSending) onBack();
          }}
        >
          กลับ
        </Button>
      ) : null}
    </form>
  );
}
