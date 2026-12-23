import { cn } from '@/lib/utils';

export const MAX_HIGHLIGHT_TAGS = 3;

export interface HighlightBadgesProps {
  /** Tag labels from the API, e.g. "ห้องมุม", "วิวสวน". */
  tags: readonly string[];
  /** Cards show 3; the room page may show more. */
  max?: number;
  className?: string;
}

/** White pills naming a room's highlights; renders nothing when there are none. */
export function HighlightBadges({
  tags,
  max = MAX_HIGHLIGHT_TAGS,
  className,
}: HighlightBadgesProps) {
  const shown = tags.slice(0, max);
  if (shown.length === 0) return null;

  return (
    <ul role="list" aria-label="จุดเด่น" className={cn('flex flex-wrap gap-1.5', className)}>
      {shown.map((tag, i) => (
        <li
          key={`${i}-${tag}`}
          className="max-w-full truncate rounded-full bg-surface px-2.5 py-0.5 text-xs font-semibold text-ink"
        >
          {tag}
        </li>
      ))}
    </ul>
  );
}
