'use client';

import { formatThaiDate } from '@tew-resident/shared/dates';
import { floorSchema } from '@tew-resident/shared/schemas/floors';
import {
  adminRoomSchema,
  type ArchivedItems,
  archivedSchema,
} from '@tew-resident/shared/schemas/rooms';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { EmptyState } from '@/components/states/EmptyState';
import { Button, buttonVariants } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import type { ApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';

import { ConfirmDialog } from './ConfirmDialog';
import { ResultBar } from './ResultBar';

type Item =
  | ({ kind: 'room' } & ArchivedItems['rooms'][number])
  | ({ kind: 'floor' } & ArchivedItems['floors'][number]);

const nameOf = (item: Item) => (item.kind === 'room' ? `ห้อง ${item.number}` : item.label);

async function restore(item: Item): Promise<void> {
  await sendOnce<unknown>(
    () =>
      item.kind === 'room'
        ? apiRequest('POST', `/api/admin/rooms/${item.id}/restore`, { schema: adminRoomSchema })
        : apiRequest('POST', `/api/admin/floors/${item.id}/restore`, { schema: floorSchema }),
    async () => {
      const now = await apiRequest('GET', '/api/admin/rooms/archived', { schema: archivedSchema });
      const left: readonly { id: string }[] = item.kind === 'room' ? now.rooms : now.floors;
      return left.some(({ id }) => id === item.id) ? undefined : item;
    },
  );
}

/** What to do about a number that is in use again. */
function explain({ code }: ApiError, item: Item): ReactNode {
  if (code === 'DUPLICATE_ROOM_NUMBER') {
    return `มีห้องเลข ${item.number} ใช้งานอยู่แล้ว ให้เปลี่ยนเลขห้องของห้องที่ใช้งานอยู่ที่หน้าห้องก่อน แล้วกลับมากู้คืนอีกครั้ง`;
  }
  if (code === 'DUPLICATE_FLOOR_NUMBER') {
    const number = item.kind === 'room' ? item.floor.number : item.number;
    return `มีชั้นเลข ${number} ใช้งานอยู่แล้ว ให้เปลี่ยนเลขชั้นของชั้นที่ใช้งานอยู่ที่หน้าห้องก่อน แล้วกลับมากู้คืนอีกครั้ง`;
  }
  return null;
}

/** Archived rooms and floors, and the way back for them (AC-39). */
export function ArchivedList({ items }: { items: ArchivedItems }) {
  const router = useRouter();
  const [asked, setAsked] = useState<Item | null>(null);
  const [message, setMessage] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const hasChanged = useRef(false);

  useEffect(() => {
    if (!hasChanged.current) return;
    hasChanged.current = false;
    // The button that was pressed is gone with its row.
    if (document.activeElement === document.body) top.current?.focus({ preventScroll: true });
  }, [items]);

  async function confirm(item: Item) {
    await restore(item);
    setAsked(null);
    setMessage(`กู้คืน${item.kind === 'room' ? '' : ' '}${nameOf(item)} แล้ว`);
    hasChanged.current = true;
    router.refresh();
  }

  const rows = (list: Item[]) => (
    <ul role="list" className="divide-y divide-line rounded-2xl border border-line bg-surface">
      {list.map((item) => (
        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="min-w-0">
            <p className="font-semibold break-words text-ink">{nameOf(item)}</p>
            <p className="text-sm text-ink-muted">
              {item.kind === 'room'
                ? `${item.typeName} · ${item.floor.label}${item.floor.archived ? ' (อยู่ในที่เก็บด้วย)' : ''} · `
                : ''}
              เก็บเมื่อ {formatThaiDate(item.archivedAt)}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={`กู้คืน ${nameOf(item)}`}
            onClick={() => setAsked(item)}
          >
            กู้คืน
          </Button>
        </li>
      ))}
    </ul>
  );

  return (
    <div ref={top} tabIndex={-1} className="space-y-6 outline-none">
      {items.rooms.length + items.floors.length === 0 ? (
        <EmptyState
          title="ยังไม่มีห้องหรือชั้นในที่เก็บ"
          description="ห้องที่มีประวัติจะมาอยู่ที่นี่เมื่อลบออกจากผังห้อง"
          action={
            <Link
              href="/admin/rooms"
              prefetch={false}
              className={buttonVariants({ variant: 'secondary' })}
            >
              ไปที่หน้าห้อง
            </Link>
          }
        />
      ) : null}
      {items.rooms.length > 0 ? (
        <section aria-labelledby="archived-rooms">
          <h2 id="archived-rooms" className="mb-2.5 text-lg font-semibold text-ink">
            ห้อง
          </h2>
          {rows(items.rooms.map((room) => ({ kind: 'room', ...room })))}
        </section>
      ) : null}
      {items.floors.length > 0 ? (
        <section aria-labelledby="archived-floors">
          <h2 id="archived-floors" className="mb-2.5 text-lg font-semibold text-ink">
            ชั้น
          </h2>
          {rows(items.floors.map((floor) => ({ kind: 'floor', ...floor })))}
        </section>
      ) : null}
      <div className="sticky bottom-0 py-3">
        <ResultBar message={message} onDismiss={() => setMessage('')} />
      </div>
      <ConfirmDialog
        isOpen={asked !== null}
        title={asked ? `กู้คืน${asked.kind === 'room' ? '' : ' '}${nameOf(asked)}` : ''}
        confirmLabel="กู้คืน"
        onClose={() => setAsked(null)}
        onConfirm={() => (asked ? confirm(asked) : Promise.resolve())}
        explain={(error) => (asked ? explain(error, asked) : null)}
      >
        {asked?.kind === 'room' ? (
          <p>
            ห้องนี้จะกลับไปอยู่ในผังห้องและแสดงบนเว็บอีกครั้ง พร้อมประวัติเดิม
            {asked.floor.archived ? ` โดย ${asked.floor.label} จะกลับมาด้วย` : ''}
          </p>
        ) : (
          <p>ชั้นนี้จะกลับไปอยู่ในผังห้อง แต่ห้องในชั้นนี้จะไม่กลับมาเอง ต้องกู้คืนทีละห้อง</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
