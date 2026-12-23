'use client';

import { VERIFICATION_CODE_LENGTH } from '@tew-resident/shared/booking-rules';

import { TextField } from '@/components/ui/field';

const THAI_ZERO = '๐'.charCodeAt(0);

/** The digits of what was typed or pasted, Thai ones too: at most one code. */
const digitsOf = (typed: string) =>
  typed
    .replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - THAI_ZERO))
    .replace(/[^0-9]/g, '')
    .slice(0, VERIFICATION_CODE_LENGTH);

/**
 * The code of an email, as `code`: one field, so that pasting works everywhere and phones can fill
 * it in. "123 456" becomes "123456". It has no maxlength, which would cut a pasted code with a
 * space short.
 */
export function CodeInput({ error }: { error?: string | undefined }) {
  return (
    <TextField
      name="code"
      label={`รหัส ${VERIFICATION_CODE_LENGTH} หลัก`}
      error={error}
      inputMode="numeric"
      autoComplete="one-time-code"
      autoCapitalize="none"
      spellCheck={false}
      placeholder={'•'.repeat(VERIFICATION_CODE_LENGTH)}
      className="text-center font-heading text-2xl tracking-[0.35em] placeholder:text-ink-muted"
      onInput={(event) => {
        const input = event.currentTarget;
        const digits = digitsOf(input.value);
        if (digits !== input.value) input.value = digits;
      }}
    />
  );
}
