'use client';

import { CircleAlert, Eye, EyeOff } from 'lucide-react';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';

import { cn } from '@/lib/utils';

/** The message under a field in error: ink text, with the icon in the error colour (plan A5). */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1 flex items-start gap-1 text-xs font-semibold text-ink">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-cta" />
      <span>{children}</span>
    </p>
  );
}

// 16px text: iPhones zoom into a smaller field when it gets the focus.
const inputClass =
  'h-12 w-full min-w-0 rounded-xl border border-control-border bg-surface px-3 text-base text-ink aria-invalid:border-2 aria-invalid:border-cta';

export interface TextFieldProps extends Omit<ComponentProps<'input'>, 'id' | 'name'> {
  /** The key of the value in the request, and of its message in `fields`. */
  name: string;
  label: string;
  /** Always shown, e.g. the rule for a new password. */
  hint?: string | undefined;
  /** `form.errors[name]` of useApiForm. */
  error?: string | undefined;
  /** Inside the right end of the input. */
  action?: ReactNode;
}

/** A labelled input with its hint and error, both read out with it. Uncontrolled. */
export function TextField({
  name,
  label,
  hint,
  error,
  action,
  className,
  ...input
}: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error && errorId, hint && hintId].filter(Boolean).join(' ');
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={cn(inputClass, action && 'pr-12', className)}
          {...input}
        />
        {action}
      </div>
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      {hint ? (
        <p id={hintId} className="mt-1 text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const EmailField = (props: Omit<TextFieldProps, 'type'>) => (
  <TextField type="email" inputMode="email" autoCapitalize="none" spellCheck={false} {...props} />
);

export interface PasswordFieldProps extends Omit<TextFieldProps, 'type' | 'action'> {
  autoComplete: 'current-password' | 'new-password';
}

/** A password with a button that shows what was typed. */
export function PasswordField(props: PasswordFieldProps) {
  const [isShown, setShown] = useState(false);
  const Icon = isShown ? EyeOff : Eye;
  return (
    <TextField
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      {...props}
      type={isShown ? 'text' : 'password'}
      action={
        <button
          type="button"
          aria-pressed={isShown}
          onClick={() => setShown(!isShown)}
          className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-xl text-ink-muted hover:text-ink"
        >
          <Icon aria-hidden="true" className="size-5" />
          <span className="sr-only">แสดงรหัสผ่าน</span>
        </button>
      }
    />
  );
}
