'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { copyText } from '@/lib/copy-text';

const SHOWN_MS = 4000;

export interface CopyButtonProps {
  /** Copied exactly as it is. */
  value: string;
  /** What it is, after "คัดลอก": "เลขบัญชี". */
  what: string;
  /** What to press to copy it by hand, after "กดค้างที่". */
  where?: string;
}

export function CopyButton({ value, what, where = 'ตัวเลข' }: CopyButtonProps) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (result !== 'copied') return;
    const timer = setTimeout(() => setResult(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [result]);
  const Icon = result === 'copied' ? Check : Copy;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Button
        type="button"
        variant="secondary"
        onClick={() =>
          void copyText(value).then((isDone) => setResult(isDone ? 'copied' : 'failed'))
        }
      >
        <Icon aria-hidden="true" />
        คัดลอก{what}
      </Button>
      <span role="status" className="text-sm font-semibold text-ink">
        {result === 'copied' ? 'คัดลอกแล้ว' : null}
        {result === 'failed' ? `คัดลอกให้ไม่ได้ กดค้างที่${where}เพื่อเลือกแล้วคัดลอกเอง` : null}
      </span>
    </div>
  );
}
