'use client';

import { ImagePlus } from 'lucide-react';
import { useId } from 'react';

import { buttonVariants } from '@/components/ui/button';
import { MAX_PICTURE_TEXT, PICTURE_ACCEPT } from '@/lib/pictures';
import { cn } from '@/lib/utils';

export interface PictureInputProps {
  label: string;
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  /** After the rule about type and size. */
  hint?: string;
}

/** A button that opens the pictures of the phone or computer. Check them with pictureProblem. */
export function PictureInput({
  label,
  onFiles,
  multiple = false,
  disabled = false,
  hint = '',
}: PictureInputProps) {
  const hintId = useId();
  return (
    <div>
      <label
        className={cn(
          buttonVariants(),
          'relative w-full cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary has-disabled:pointer-events-none has-disabled:opacity-50 sm:w-auto',
        )}
      >
        <ImagePlus aria-hidden="true" />
        {label}
        <input
          type="file"
          accept={PICTURE_ACCEPT}
          multiple={multiple}
          disabled={disabled}
          aria-describedby={hintId}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            // So that the same file can be chosen again.
            event.target.value = '';
            if (files.length > 0) onFiles(files);
          }}
        />
      </label>
      <p id={hintId} className="mt-1 text-xs text-ink-muted">
        ใช้รูป JPG, PNG หรือ WebP ไม่เกิน {MAX_PICTURE_TEXT} ต่อรูป {hint}
      </p>
    </div>
  );
}
