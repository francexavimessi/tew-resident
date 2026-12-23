'use client';

import { formatThaiDateTime } from '@tew-resident/shared/dates';
import type { BlocklistItem, BlocklistPage } from '@tew-resident/shared/schemas/contacts';
import { Ban, Plus } from 'lucide-react';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';

import { AdminDialog } from './AdminDialog';
import { AdminList, type AdminListTab } from './AdminList';
import { BLOCK_KIND_TH, BlockContactDialog, UnblockContactDialog } from './BlockContactDialog';
import { useListResult } from './use-list-result';

const TABS: readonly [AdminListTab, ...AdminListTab[]] = [
  { status: 'ACTIVE', label: 'บล็อกอยู่', empty: 'ไม่มีผู้ติดต่อที่ถูกบล็อก' },
  { status: 'REMOVED', label: 'ปลดบล็อกแล้ว', empty: 'ยังไม่มีรายการที่ปลดบล็อก' },
];

export interface BlocklistTableProps {
  /** GET /api/admin/blocklist, for this status. */
  list: BlocklistPage;
  status: 'ACTIVE' | 'REMOVED';
}

/** /admin/blocklist: emails and phone numbers that may not book, and those that did not (AC-53). */
export function BlocklistTable({ list, status }: BlocklistTableProps) {
  const [open, setOpen] = useState<'new' | BlocklistItem | null>(null);
  const result = useListResult(list);
  useRefreshOnReturn();

  const outcome = {
    onDone: (message: string) => {
      setOpen(null);
      result.show({ message });
    },
    onConflict: (message: string) => {
      setOpen(null);
      result.show({ message, isProblem: true });
    },
  };
  return (
    <>
      <AdminList
        title="รายการบล็อก"
        name="รายการบล็อก"
        path="/admin/blocklist"
        tabs={TABS}
        status={status}
        usual="ACTIVE"
        list={list}
        result={result}
        action={
          <Button type="button" onClick={() => setOpen('new')}>
            <Plus aria-hidden="true" />
            บล็อกผู้ติดต่อ
          </Button>
        }
        renderItem={(item) => <Row key={item.id} item={item} onUnblock={() => setOpen(item)} />}
      />
      <AdminDialog isOpen={open !== null} onClose={() => setOpen(null)}>
        {open === null ? null : open === 'new' ? (
          <BlockContactDialog {...outcome} />
        ) : (
          <UnblockContactDialog block={open} {...outcome} />
        )}
      </AdminDialog>
    </>
  );
}

function Row({ item, onUnblock }: { item: BlocklistItem; onUnblock: () => void }) {
  const id = useId();
  const { kind, value, reason, createdAt, createdBy, removedAt, removedBy, removeReason } = item;
  return (
    <li
      aria-labelledby={id}
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm text-ink"
    >
      <div className="min-w-0 flex-1 basis-60 space-y-1 break-words">
        <p className="text-base">
          <span className="text-sm text-ink-muted">{BLOCK_KIND_TH[kind]}</span>{' '}
          <span id={id} className="font-semibold">
            {value}
          </span>
        </p>
        <p className="whitespace-pre-line">
          <Ban aria-hidden="true" className="mr-1 inline size-3.5 text-cta" />
          บล็อก: {reason}
        </p>
        <p className="text-ink-muted">
          {createdBy.fullName} · {formatThaiDateTime(createdAt)}
        </p>
        {removedAt ? (
          <>
            <p className="whitespace-pre-line">ปลดบล็อก: {removeReason}</p>
            <p className="text-ink-muted">
              {removedBy ? `${removedBy.fullName} · ` : ''}
              {formatThaiDateTime(removedAt)}
            </p>
          </>
        ) : null}
      </div>
      {removedAt ? null : (
        <Button
          type="button"
          variant="secondary"
          aria-label={`ปลดบล็อก ${BLOCK_KIND_TH[kind]} ${value}`}
          onClick={onUnblock}
        >
          ปลดบล็อก
        </Button>
      )}
    </li>
  );
}
