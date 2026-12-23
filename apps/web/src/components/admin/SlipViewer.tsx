'use client';

import type { AdminBookingDetail } from '@tew-resident/shared/schemas/admin-bookings';
import { FileText } from 'lucide-react';
import { useState } from 'react';

const linkClass =
  'inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary underline underline-offset-4';

export interface SlipViewerProps {
  slip: AdminBookingDetail['depositSlip'];
  /** For saving it, without the ending and without anything about the person. */
  fileName: string;
}

/**
 * A slip of a visitor, from `/api/files`: private, so a plain <img> that the API answers with
 * `no-store`, and never the image optimizer.
 */
export function SlipViewer({ slip, fileName }: SlipViewerProps) {
  const [hasFailed, setFailed] = useState(false);
  if (!slip) return <p className="text-sm text-ink-muted">ยังไม่แนบสลิป</p>;
  const { url, isPdf } = slip;
  return (
    <div>
      {isPdf ? null : hasFailed ? (
        <p className="text-sm text-ink">แสดงรูปสลิปไม่ได้ ลองเปิดเต็มจอด้านล่าง</p>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt="สลิปมัดจำ"
          onError={() => setFailed(true)}
          className="h-72 w-full rounded-xl border border-line bg-ground object-contain"
        />
      )}
      <div className="flex flex-wrap gap-x-4">
        <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
          <FileText aria-hidden="true" className="size-4" />
          {isPdf ? 'เปิดสลิป (PDF)' : 'เปิดสลิปเต็มจอ'}
          <span className="sr-only"> (เปิดในแท็บใหม่)</span>
        </a>
        {isPdf ? (
          <a href={url} download={`${fileName}.pdf`} className={linkClass}>
            บันทึกไฟล์
          </a>
        ) : null}
      </div>
    </div>
  );
}
