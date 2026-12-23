'use client';

import { MAX_REASON_LENGTH, reasonSchema } from '@tew-resident/shared/schemas/booking';
import type { ReactNode } from 'react';
import { z } from 'zod';

import { useApiForm } from '@/components/forms/use-api-form';
import { TextAreaField } from '@/components/ui/field';

import { StepForm } from './StepForm';

export const reasonFormSchema = z.object({ reason: reasonSchema });

export function ReasonField({
  error,
  hint,
}: {
  error: string | undefined;
  /** Who will read it. */
  hint?: string | undefined;
}) {
  return (
    <TextAreaField
      name="reason"
      label="เหตุผล"
      maxLength={MAX_REASON_LENGTH}
      hint={hint}
      error={error}
    />
  );
}

export interface ReasonDialogProps {
  title: string;
  /** What will happen, in full. */
  children: ReactNode;
  /** The action itself, e.g. "ปฏิเสธการจอง". */
  submitLabel: string;
  hint?: string | undefined;
  /** Does it; an ApiError that it throws is shown, and what was typed stays. */
  onSubmit: (reason: string) => Promise<void>;
  onBack?: (() => void) | undefined;
}

/** An action that needs a reason (AC-13, AC-56). Goes inside an AdminDialog. */
export function ReasonDialog({
  title,
  children,
  submitLabel,
  hint,
  onSubmit,
  onBack,
}: ReasonDialogProps) {
  const form = useApiForm({
    schema: reasonFormSchema,
    send: ({ reason }) => onSubmit(reason),
  });
  return (
    <StepForm form={form} title={title} submitLabel={submitLabel} onBack={onBack}>
      <div className="space-y-2 text-ink">{children}</div>
      <ReasonField error={form.errors.reason} hint={hint} />
    </StepForm>
  );
}
