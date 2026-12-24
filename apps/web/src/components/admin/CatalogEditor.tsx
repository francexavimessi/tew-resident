'use client';

import { removalSchema } from '@tew-resident/shared/schemas/fields';
import { ArchiveRestore, Pencil, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { type FieldErrors, useApiForm } from '@/components/forms/use-api-form';
import { EmptyState } from '@/components/states/EmptyState';
import { Button } from '@/components/ui/button';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';

import { AdminDialog } from './AdminDialog';
import { changedFields } from './changed-fields';
import { ConfirmAction } from './ItemDialogParts';
import { NO_NOTICE } from './ResultBar';
import { saveSection } from './save-section';
import { useSettings } from './settings-state';
import { SortableList } from './SortableList';
import { StepForm } from './StepForm';
import { useSavedOrder } from './use-saved-order';

interface CatalogItem {
  id: string;
  /** Only of lists where DELETE keeps what is in use. */
  archived?: boolean;
}

/** One of the lists an admin keeps (T19). They all work in the same way. */
export interface Catalog<Item extends CatalogItem, Values extends object> {
  path: `/api/admin/${string}`;
  /** One of it, e.g. "จุดเด่น". */
  noun: string;
  /** "เพิ่ม<addWhat>"; else the noun. */
  addWhat?: string;
  itemSchema: z.ZodType<Item>;
  formSchema: z.ZodType<Values>;
  nameOf: (item: Item) => string;
  /** The fields of the form. */
  fields: (form: { item: Item | undefined; errors: FieldErrors }) => ReactNode;
  /** What a new item gets that is not in the form. */
  extra?: ((values: Values) => object) | undefined;
  /** In the list, beside the buttons. */
  summary: (item: Item) => ReactNode;
  /** Rooms that have it: with any, DELETE archives it. Left out: DELETE always deletes. */
  usedBy?: (item: Item) => number;
  /** What happens when it is removed. */
  removal: (item: Item) => ReactNode;
}

/** With the item as it was then: another admin may have removed it from the list since. */
type Open<Item> = { step: 'new' } | { step: 'edit' | 'remove'; item: Item };

export interface CatalogEditorProps<Item extends CatalogItem, Values extends object> {
  catalog: Catalog<Item, Values>;
  /** Of the page, in the order of the site. */
  items: readonly Item[];
  /** While there is nothing yet. */
  emptyText: string;
}

export function CatalogEditor<Item extends CatalogItem, Values extends object>({
  catalog,
  items: fromPage,
  emptyText,
}: CatalogEditorProps<Item, Values>) {
  const { path, noun, addWhat = noun, itemSchema, nameOf, summary } = catalog;
  const { say, onChanged } = useSettings();
  const [open, setOpen] = useState<Open<Item> | null>(null);
  // What a change answers shows at once; the page read again after it replaces it.
  const [lastPage, setLastPage] = useState(fromPage);
  const [items, setItems] = useState(fromPage);
  if (lastPage !== fromPage) {
    setLastPage(fromPage);
    setItems(fromPage);
  }
  const list = useRef<HTMLDivElement>(null);
  const hasRemoved = useRef(false);
  // The button that opened the dialog went with its item.
  useEffect(() => {
    if (!hasRemoved.current || open) return;
    hasRemoved.current = false;
    if (document.activeElement === document.body) list.current?.focus({ preventScroll: true });
  }, [items, open]);

  const read = () => apiRequest('GET', path, { schema: z.array(itemSchema) });

  function done(step: Open<Item>, next: readonly Item[], message: string) {
    setItems(next);
    // Not another dialog that was opened while the answer was on its way.
    setOpen((current) => (current === step ? null : current));
    say({ message });
    onChanged();
  }

  const order = useSavedOrder({
    items,
    save: (ids) =>
      sendOnce(
        () => apiRequest('PUT', `${path}/order`, { body: { ids }, schema: z.array(itemSchema) }),
        async () => {
          const now = await read();
          return now.map(({ id }) => id).join() === ids.join() ? now : undefined;
        },
      ),
    onSaved: (saved) => {
      setItems(saved);
      onChanged();
    },
    onChangedElsewhere: async () => setItems(await read()),
  });

  const add = (
    <Button type="button" onClick={() => setOpen({ step: 'new' })}>
      <Plus aria-hidden="true" />
      เพิ่ม{addWhat}
    </Button>
  );

  return (
    <div ref={list} tabIndex={-1} className="space-y-3 outline-none">
      {items.length === 0 ? (
        <EmptyState title={`ยังไม่มี${noun}`} description={emptyText} action={add} />
      ) : (
        <>
          <SortableList
            label={`${noun} เรียงตามที่แสดงบนเว็บ`}
            items={order.ordered}
            nameOf={nameOf}
            onReorder={(ids) => {
              say(NO_NOTICE);
              void order.reorder(ids);
            }}
          >
            {(item, _, { handle, moveButtons }) => (
              <div className="flex flex-wrap items-center gap-2 p-2 sm:flex-nowrap">
                {handle}
                <div className="min-w-0 flex-1 basis-32 break-words text-ink">{summary(item)}</div>
                <div className="ml-auto flex items-center max-sm:flex-wrap">
                  {moveButtons}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="ml-1 h-11"
                    aria-label={`แก้ไข ${nameOf(item)}`}
                    aria-haspopup="dialog"
                    onClick={() => setOpen({ step: 'edit', item })}
                  >
                    <Pencil aria-hidden="true" />
                    แก้ไข
                  </Button>
                </div>
              </div>
            )}
          </SortableList>
          <FormError error={order.error} />
          {add}
        </>
      )}

      <AdminDialog isOpen={open !== null} onClose={() => setOpen(null)}>
        {open?.step === 'remove' ? (
          <Remove
            catalog={catalog}
            item={open.item}
            read={read}
            onTurned={(next, item) => {
              setItems(next);
              setOpen({ step: 'remove', item });
            }}
            onDone={(next, message) => {
              hasRemoved.current = true;
              done(open, next, message);
            }}
            onClose={() => setOpen({ step: 'edit', item: open.item })}
          />
        ) : open ? (
          <Edit
            catalog={catalog}
            item={open.step === 'edit' ? open.item : undefined}
            items={items}
            read={read}
            onItems={setItems}
            onDone={(next, message) => done(open, next, message)}
            onRemove={(item) => setOpen({ step: 'remove', item })}
          />
        ) : null}
      </AdminDialog>
    </div>
  );
}

const hasAll = (values: object, item: object) =>
  Object.keys(changedFields(values, { ...item })).length === 0;

function Edit<Item extends CatalogItem, Values extends object>({
  catalog: { path, noun, addWhat = noun, itemSchema, formSchema, nameOf, fields, extra, usedBy },
  item,
  items,
  read,
  onItems,
  onDone,
  onRemove,
}: {
  catalog: Catalog<Item, Values>;
  /** Left out: a new one. */
  item: Item | undefined;
  items: readonly Item[];
  read: () => Promise<Item[]>;
  /** Somebody else has changed the list. */
  onItems: (items: readonly Item[]) => void;
  onDone: (items: readonly Item[], message: string) => void;
  onRemove: (item: Item) => void;
}) {
  async function change(body: Partial<Values> | { archived: false }, before: Item): Promise<Item> {
    const itemPath = `${path}/${before.id}` as const;
    let latest: Item[] | null = null;
    try {
      const result = await saveSection<object, Item>({
        values: body,
        base: before,
        read: async () => {
          latest = await read();
          const now = latest.find(({ id }) => id === before.id);
          if (!now) throw new ApiError(404, 'NOT_FOUND', '');
          return now;
        },
        write: (changes) => apiRequest('PATCH', itemPath, { body: changes, schema: itemSchema }),
      });
      if (result.kind === 'saved') return result.saved;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
      onItems(items.filter(({ id }) => id !== before.id));
      throw new ApiError(404, 'NOT_FOUND', `${noun}นี้ถูกลบไปแล้ว ปิดหน้าต่างนี้แล้วเพิ่มใหม่ถ้ายังต้องการ`);
    }
    if (latest) onItems(latest);
    throw new ApiError(
      409,
      'ITEM_CHANGED',
      'แอดมินคนอื่นเพิ่งแก้รายการนี้ จึงยังไม่ได้บันทึก ปิดหน้าต่างนี้แล้วเปิดใหม่ เพื่อดูค่าล่าสุดก่อน',
    );
  }
  const replaced = (saved: Item) => items.map((other) => (other.id === saved.id ? saved : other));

  const form = useApiForm({
    schema: formSchema,
    send: async (values) => {
      if (item) {
        if (hasAll(values, item)) {
          throw new ApiError(400, 'VALIDATION', 'ยังไม่ได้แก้ไขอะไร');
        }
        const saved = await change(values, item);
        onDone(replaced(saved), `บันทึก${noun} ${nameOf(saved)} แล้ว`);
        return;
      }
      const body = { ...values, ...extra?.(values) };
      const known = new Set(items.map(({ id }) => id));
      const saved = await sendOnce(
        () => apiRequest('POST', path, { body, schema: itemSchema }),
        async () => (await read()).find((other) => !known.has(other.id) && hasAll(body, other)),
      );
      onDone([...items, saved], `เพิ่ม${noun} ${nameOf(saved)} แล้ว`);
    },
  });
  const isUsed = item !== undefined && (usedBy?.(item) ?? 0) > 0;
  return (
    <div className="space-y-3">
      <StepForm form={form} title={item ? `แก้ไข${noun}` : `เพิ่ม${addWhat}`} submitLabel="บันทึก">
        {fields({ item, errors: form.errors })}
      </StepForm>
      {item ? (
        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          {item.archived ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                form.run(async () => {
                  const saved = await change({ archived: false }, item);
                  onDone(replaced(saved), `นำ${noun} ${nameOf(saved)} กลับมาใช้แล้ว`);
                })
              }
            >
              <ArchiveRestore aria-hidden="true" />
              นำกลับมาใช้
            </Button>
          ) : null}
          {item.archived && isUsed ? null : (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                if (!form.isSending) onRemove(item);
              }}
            >
              <Trash2 aria-hidden="true" />
              {isUsed ? `เลิกใช้${noun}นี้` : `ลบ${noun}นี้`}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Whether it will be deleted or only no longer offered is checked once more before it is sent, so
 * that nothing is deleted that was said to be kept.
 */
function Remove<Item extends CatalogItem, Values extends object>({
  catalog: { path, noun, nameOf, usedBy, removal },
  item,
  read,
  onTurned,
  onDone,
  onClose,
}: {
  catalog: Catalog<Item, Values>;
  item: Item;
  read: () => Promise<Item[]>;
  /** The list, and the item, with which another question has to be asked. */
  onTurned: (items: readonly Item[], item: Item) => void;
  onDone: (items: readonly Item[], message: string) => void;
  onClose: () => void;
}) {
  const [hasTurned, setTurned] = useState(false);
  const isUsed = (usedBy?.(item) ?? 0) > 0;
  const name = nameOf(item);

  async function remove() {
    const before = await read();
    const now = before.find(({ id }) => id === item.id);
    if (now && (usedBy?.(now) ?? 0) > 0 !== isUsed) {
      onTurned(before, now);
      setTurned(true);
      return;
    }
    const result = now
      ? await sendOnce(
          async () =>
            (await apiRequest('DELETE', `${path}/${item.id}`, { schema: removalSchema })).result,
          async () => {
            const after = (await read()).find(({ id }) => id === item.id);
            if (!after) return 'DELETED';
            return after.archived ? 'ARCHIVED' : undefined;
          },
        )
      : 'DELETED';
    if (result === 'DELETED') {
      onDone(
        before.filter(({ id }) => id !== item.id),
        `ลบ${noun} ${name} แล้ว`,
      );
    } else {
      onDone(
        before.map((other) => (other.id === item.id ? { ...other, archived: true } : other)),
        `เลิกใช้${noun} ${name} แล้ว`,
      );
    }
  }

  return (
    <ConfirmAction
      title={isUsed ? `เลิกใช้${noun} ${name}` : `ลบ${noun} ${name}`}
      confirmLabel={isUsed ? 'เลิกใช้' : 'ลบถาวร'}
      closeLabel="กลับ"
      onConfirm={remove}
      onClose={onClose}
    >
      {hasTurned ? <TipBox>จำนวนห้องที่ใช้รายการนี้เพิ่งเปลี่ยน กรุณาอ่านอีกครั้งก่อนยืนยัน</TipBox> : null}
      {removal(item)}
    </ConfirmAction>
  );
}
