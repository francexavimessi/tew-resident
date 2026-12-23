import { MessageCircle, Phone } from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';
import { telHref } from '@/lib/contact';
import { cn } from '@/lib/utils';

export interface ContactButtonsProps {
  phone: string | null;
  /** An https LINE URL (lineUrl() of the settings), or null. */
  lineUrl: string | null;
  /** Shown after "LINE", e.g. the LINE ID; only plain IDs, never a URL. */
  lineId?: string | null | undefined;
  className?: string;
}

/** "โทร 0X…" (tel:) and "LINE" (new tab) as secondary buttons; only those the dorm has set. */
export function ContactButtons({ phone, lineUrl, lineId, className }: ContactButtonsProps) {
  const tel = telHref(phone);
  if (!tel && !lineUrl) return null;
  const lineName = lineId && !lineId.includes('://') ? ` ${lineId}` : '';
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {tel ? (
        <a href={tel} className={buttonVariants({ variant: 'secondary' })}>
          <Phone aria-hidden="true" />
          โทร {phone}
        </a>
      ) : null}
      {lineUrl ? (
        <a
          href={lineUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ variant: 'secondary' })}
        >
          <MessageCircle aria-hidden="true" />
          LINE{lineName}
          <span className="sr-only"> (เปิดในแท็บใหม่)</span>
        </a>
      ) : null}
    </div>
  );
}
