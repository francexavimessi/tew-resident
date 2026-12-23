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

interface FieldFrameProps {
  label: string;
  /** Always shown, e.g. the rule for a new password. */
  hint?: string | undefined;
  /** `form.errors[name]` of useApiForm. */
  error?: string | undefined;
}

/** What a control needs so that its label, hint and error are read out with it. */
interface ControlProps {
  id: string;
  'aria-invalid': true | undefined;
  'aria-describedby': string | undefined;
}

function FieldFrame({
  label,
  hint,
  error,
  children,
}: FieldFrameProps & { children: (control: ControlProps) => ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error && errorId, hint && hintId].filter(Boolean).join(' ');
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
        {label}
      </label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy || undefined,
      })}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      {hint ? (
        <p id={hintId} className="mt-1 text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface TextFieldProps
  extends Omit<ComponentProps<'input'>, 'id' | 'name'>, FieldFrameProps {
  /** The key of the value in the request, and of its message in `fields`. */
  name: string;
  /** Inside the right end of the input. */
  action?: ReactNode;
}

/** A labelled input with its hint and error, both read out with it. Uncontrolled. */
export function TextField({ label, hint, error, action, className, ...input }: TextFieldProps) {
  return (
    <FieldFrame label={label} hint={hint} error={error}>
      {(control) => (
        <div className="relative">
          <input {...control} className={cn(inputClass, action && 'pr-12', className)} {...input} />
          {action}
        </div>
      )}
    </FieldFrame>
  );
}

export interface TextAreaFieldProps
  extends Omit<ComponentProps<'textarea'>, 'id' | 'name'>, FieldFrameProps {
  name: string;
}

export function TextAreaField({ label, hint, error, className, ...input }: TextAreaFieldProps) {
  return (
    <FieldFrame label={label} hint={hint} error={error}>
      {(control) => (
        <textarea
          {...control}
          rows={3}
          className={cn(inputClass, 'h-auto py-2.5', className)}
          {...input}
        />
      )}
    </FieldFrame>
  );
}

export interface SelectFieldProps
  extends Omit<ComponentProps<'select'>, 'id' | 'name'>, FieldFrameProps {
  name: string;
  /** Pass a first `<option value="">` when nothing is chosen yet. */
  children: ReactNode;
}

/** The select of the browser itself: a phone shows its own picker. */
export function SelectField({ label, hint, error, className, ...select }: SelectFieldProps) {
  return (
    <FieldFrame label={label} hint={hint} error={error}>
      {(control) => <select {...control} className={cn(inputClass, className)} {...select} />}
    </FieldFrame>
  );
}

export interface CheckboxGroupProps {
  /** Shared by all: list it in `lists` of useApiForm. */
  name: string;
  legend: string;
  options: readonly { value: string; label: string; icon?: ReactNode }[];
  defaultValues?: readonly string[] | undefined;
  hint?: string | undefined;
  error?: string | undefined;
}

/** Any number of choices of one list. */
export function CheckboxGroup({
  name,
  legend,
  options,
  defaultValues = [],
  hint,
  error,
}: CheckboxGroupProps) {
  const errorId = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm font-semibold text-ink">{legend}</legend>
      {hint ? <p className="mb-1.5 text-xs text-ink-muted">{hint}</p> : null}
      <ul role="list" className="flex flex-wrap gap-2">
        {options.map(({ value, label, icon }) => (
          <li key={value}>
            <label className="flex min-h-11 items-center gap-2 rounded-xl border border-control-border bg-surface px-3 text-sm text-ink has-checked:border-primary has-checked:bg-primary-tint">
              <input
                type="checkbox"
                name={name}
                value={value}
                defaultChecked={defaultValues.includes(value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                className="size-5 shrink-0 accent-primary"
              />
              {icon}
              {label}
            </label>
          </li>
        ))}
      </ul>
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </fieldset>
  );
}

export interface RadioFieldProps {
  name: string;
  legend: string;
  /** Say in the hint why one is disabled. */
  options: readonly { value: string; label: string; hint?: string; isDisabled?: boolean }[];
  /** Left out: nothing is chosen, so the person has to. */
  defaultValue?: string | undefined;
  onChange?: (value: string) => void;
  error?: string | undefined;
}

/** One of a few choices, all in view. */
export function RadioField({
  name,
  legend,
  options,
  defaultValue,
  onChange,
  error,
}: RadioFieldProps) {
  const id = useId();
  return (
    <fieldset className="min-w-0">
      <legend id={`${id}-legend`} className="mb-1 text-sm font-semibold text-ink">
        {legend}
      </legend>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-legend`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        tabIndex={-1}
        className="grid gap-2 rounded-xl outline-offset-4"
      >
        {options.map(({ value, label, hint, isDisabled }) => {
          const hintId = `${id}-${value}`;
          return (
            <label
              key={value}
              className="flex min-h-11 items-start gap-2.5 rounded-xl border border-control-border bg-surface px-3 py-2.5 text-sm text-ink has-checked:border-primary has-checked:bg-primary-tint has-disabled:border-line has-disabled:bg-ground has-disabled:text-ink-muted"
            >
              <input
                type="radio"
                name={name}
                value={value}
                defaultChecked={value === defaultValue}
                disabled={isDisabled}
                onChange={() => onChange?.(value)}
                aria-labelledby={`${hintId}-label`}
                aria-describedby={hint && hintId}
                className="size-5 shrink-0 accent-primary"
              />
              <span className="min-w-0">
                <span id={`${hintId}-label`} className="block font-semibold">
                  {label}
                </span>
                {hint ? (
                  <span id={hintId} className="block text-ink-muted">
                    {hint}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </fieldset>
  );
}

export interface SwitchFieldProps {
  name: string;
  label: string;
  /** What it does. */
  hint?: ReactNode;
  /** Uncontrolled; else `checked` with `onChange`. */
  defaultChecked?: boolean;
  checked?: boolean;
  onChange?: (isOn: boolean) => void;
}

/** Something that is on or off. In a form: `switchedOn` reads it. */
export function SwitchField({ label, hint, onChange, ...input }: SwitchFieldProps) {
  const id = useId();
  return (
    <div className="rounded-xl border border-control-border bg-surface px-3 py-2.5 has-checked:border-primary has-checked:bg-primary-tint">
      <label className="flex min-h-6 items-center gap-2.5 font-semibold text-ink">
        <input
          type="checkbox"
          {...input}
          onChange={(event) => onChange?.(event.target.checked)}
          aria-describedby={hint ? id : undefined}
          className="size-6 shrink-0 accent-primary"
        />
        {label}
      </label>
      {hint ? (
        <div id={id} className="mt-1 space-y-1 text-sm text-ink">
          {hint}
        </div>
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
