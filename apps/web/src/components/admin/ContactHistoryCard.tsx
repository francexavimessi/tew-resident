import { formatThaiDate } from '@tew-resident/shared/dates';
import type { ContactStanding } from '@tew-resident/shared/schemas/contacts';
import { Ban } from 'lucide-react';
import { useId } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { type Block, BLOCK_KIND_TH, type BlockTarget } from './BlockContactDialog';

type History = ContactStanding['history'];

const ROWS: readonly (readonly [key: keyof History['email'], label: string])[] = [
  ['bookings', 'จองทั้งหมด'],
  ['cancelledByBooker', 'ยกเลิกเอง'],
  ['expired', 'หมดเวลากันห้อง'],
  ['rejected', 'ถูกปฏิเสธ'],
  ['noShows', 'ไม่มาตามนัด'],
];

export interface ContactHistoryCardProps {
  contact: { email: string; phone: string };
  standing: ContactStanding;
  /** Such as that the booking on the screen is counted too. */
  note?: string | undefined;
  onBlock: (target: BlockTarget) => void;
  onUnblock: (block: Block) => void;
}

/**
 * What an email and a phone number did before, and whether they are blocked (AC-53). Of a booking
 * or a viewing alike.
 */
export function ContactHistoryCard({
  contact,
  standing: { history, blocks },
  note,
  onBlock,
  onUnblock,
}: ContactHistoryCardProps) {
  const id = useId();
  const targets = [
    { target: { kind: 'EMAIL', value: contact.email }, block: blocks.email },
    { target: { kind: 'PHONE', value: contact.phone }, block: blocks.phone },
  ] as const;
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-2xl border border-line p-3">
      <h3 id={id} className="font-semibold text-ink">
        ประวัติผู้ติดต่อ
      </h3>
      <table aria-labelledby={id} className="w-full text-sm text-ink">
        <thead>
          <tr className="text-ink-muted">
            <td />
            <th scope="col" className="px-2 py-1 text-right font-normal">
              อีเมลนี้
            </th>
            <th scope="col" className="py-1 pl-2 text-right font-normal">
              เบอร์นี้
            </th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map(([key, label]) => (
            <tr key={key} className="border-t border-line">
              <th scope="row" className="py-1.5 text-left font-normal">
                {label}
              </th>
              {[history.email[key], history.phone[key]].map((count, index) => (
                <td
                  key={index}
                  className={cn(
                    'px-2 py-1.5 text-right tabular-nums last:pr-0',
                    count > 0 && 'font-semibold',
                  )}
                >
                  {count}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {note ? <p className="text-xs text-ink-muted">{note}</p> : null}
      {targets.map(({ target, block }) => {
        const what = BLOCK_KIND_TH[target.kind];
        return (
          <div
            key={target.kind}
            role="group"
            aria-label={`${what} ${target.value}`}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3"
          >
            <div className="min-w-0 flex-1 basis-48 text-sm text-ink">
              <p className="break-words">{target.value}</p>
              {block ? (
                <>
                  <p className="mt-1 inline-flex items-center gap-1 rounded-full border border-cta px-2 text-xs leading-6 font-semibold">
                    <Ban aria-hidden="true" className="size-3.5 shrink-0 text-cta" />
                    ถูกบล็อก
                  </p>
                  <p className="mt-1 break-words whitespace-pre-line">
                    ตั้งแต่ {formatThaiDate(block.createdAt)}: {block.reason}
                  </p>
                </>
              ) : null}
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-11"
              onClick={() => (block ? onUnblock({ id: block.id, ...target }) : onBlock(target))}
            >
              {block ? 'ปลดบล็อก' : 'บล็อก'}
              {what}นี้
            </Button>
          </div>
        );
      })}
    </section>
  );
}
