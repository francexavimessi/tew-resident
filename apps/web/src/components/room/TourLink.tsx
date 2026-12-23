import { PlayCircle } from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';
import { httpsUrl } from '@/lib/contact';

export interface TourLinkProps {
  url: string | null;
}

/**
 * Link to the room's video or 360° tour (AC-42): opened in a new tab, not embedded (performance
 * and privacy, spec A5). https links only; anything else renders nothing.
 */
export function TourLink({ url }: TourLinkProps) {
  const href = httpsUrl(url);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonVariants({ variant: 'secondary' })}
    >
      <PlayCircle aria-hidden="true" />
      ดูวิดีโอหรือทัวร์ 360° ของห้อง
      <span className="sr-only"> (เปิดในแท็บใหม่)</span>
    </a>
  );
}
