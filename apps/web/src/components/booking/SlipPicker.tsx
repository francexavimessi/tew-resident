'use client';

import { FileText, Paperclip, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { MAX_PICTURE_TEXT, SLIP_ACCEPT, slipProblem } from '@/lib/pictures';
import { cn } from '@/lib/utils';

export interface SlipPickerProps {
  /** On the button: "แนบสลิปมัดจำ". */
  label: string;
  hint?: string | undefined;
  /** `form.errors.file`. Goes once another file is chosen. */
  error?: string | undefined;
  /** One had been chosen that the page does not have any more: asks for it again. */
  wasLost?: boolean;
  /** Null: nothing usable is chosen. */
  onChange?: ((file: File | null) => void) | undefined;
}

const sizeText = (bytes: number) =>
  bytes < 1_048_576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;

/**
 * Chooses a payment slip, a picture or a PDF, in the input `file` of the form around it. A file
 * that cannot be used is taken out again at once, with the reason.
 */
export function SlipPicker({ label, hint, error, wasLost = false, onChange }: SlipPickerProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [lastError, setLastError] = useState(error);
  const [isErrorOld, setErrorOld] = useState(false);
  if (error !== lastError) {
    setLastError(error);
    setErrorOld(false);
  }
  const shownError = problem ?? (isErrorOld ? undefined : error);

  function take(chosen: File | null, reason: string | null = null) {
    if (!chosen && input.current) input.current.value = '';
    setFile(chosen);
    setProblem(reason);
    setErrorOld(true);
    onChange?.(chosen);
  }
  async function check(chosen: File) {
    const reason = await slipProblem(chosen);
    // Another one was chosen while this one was read.
    if (input.current?.files?.[0] !== chosen) return;
    take(reason === null ? chosen : null, reason);
  }

  return (
    <div>
      <label
        className={cn(
          buttonVariants({ variant: 'secondary' }),
          'relative w-full cursor-pointer has-aria-invalid:border-2 has-aria-invalid:border-cta has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary',
        )}
      >
        <Paperclip aria-hidden="true" />
        {label}
        <input
          ref={input}
          type="file"
          name="file"
          accept={SLIP_ACCEPT}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={cn(shownError && `${id}-error`, `${id}-hint`)}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          onChange={(event) => {
            const [chosen] = event.target.files ?? [];
            if (chosen) void check(chosen);
            else take(null);
          }}
        />
      </label>
      {file ? (
        <div className="mt-2 flex items-center gap-2 rounded-xl bg-primary-tint py-1 pr-1 pl-3 text-sm text-ink">
          <FileText aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <p role="status" className="min-w-0 flex-1 truncate">
            {file.name} ({sizeText(file.size)})
          </p>
          <Button type="button" variant="ghost" className="px-3" onClick={() => take(null)}>
            <X aria-hidden="true" />
            เอาออก
          </Button>
        </div>
      ) : null}
      {wasLost && !file ? (
        <p className="mt-1 text-sm font-semibold text-ink">
          ไฟล์ที่เลือกไว้ก่อนหน้านี้ไม่ได้ถูกเก็บ กรุณาเลือกไฟล์สลิปอีกครั้ง
        </p>
      ) : null}
      {shownError ? <FieldError id={`${id}-error`}>{shownError}</FieldError> : null}
      <p id={`${id}-hint`} className="mt-1 text-xs text-ink-muted">
        {hint ? `${hint} ` : null}
        ใช้รูป JPG, PNG, WebP หรือไฟล์ PDF ไม่เกิน {MAX_PICTURE_TEXT}
      </p>
    </div>
  );
}
