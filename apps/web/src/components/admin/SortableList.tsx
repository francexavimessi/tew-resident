'use client';

import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  type Modifier,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { type ReactNode, type Ref, useId, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

import { useKeepEscape } from './AdminDialog';

export interface SortableListProps<Item extends { id: string }> {
  /** Names the list for screen readers. */
  label: string;
  items: readonly Item[];
  /** Read out while an item is moved, e.g. "รูปที่ 2 (ห้องน้ำ)". */
  nameOf: (item: Item, index: number) => string;
  /** Every id, in the new order. */
  onReorder: (ids: string[]) => void;
  isDisabled?: boolean;
  /** The content of one item; put `handle` and `moveButtons` where they fit. */
  children: (
    item: Item,
    index: number,
    controls: { handle: ReactNode; moveButtons: ReactNode },
  ) => ReactNode;
  /** The <ul>, which can take the focus. */
  ref?: Ref<HTMLUListElement>;
}

const upAndDown: Modifier = ({ transform }) => ({ ...transform, x: 0 });

const INSTRUCTIONS =
  'กด Space เพื่อยก แล้วกดลูกศรขึ้นหรือลงเพื่อย้าย กด Space อีกครั้งเพื่อวาง หรือกด Escape เพื่อยกเลิก';

const iconButton =
  'flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-primary-tint hover:text-ink disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-40 aria-disabled:hover:bg-transparent';

/**
 * A list, from top to bottom, that a person puts in order: by dragging the handle with a mouse or a
 * finger (the rest of an item still scrolls the page), with the keyboard, or with the buttons up and
 * down, for which nothing has to be dragged (WCAG 2.5.7).
 */
export function SortableList<Item extends { id: string }>({
  label,
  items,
  nameOf,
  onReorder,
  isDisabled = false,
  children,
  ref,
}: SortableListProps<Item>) {
  const id = useId();
  const keepEscape = useKeepEscape();
  const [moved, setMoved] = useState('');
  const hasMoved = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const ids = items.map((item) => item.id);
  const total = items.length;
  const indexOf = (itemId: string | number) => ids.indexOf(String(itemId));
  const name = (itemId: string | number) => {
    const index = indexOf(itemId);
    const item = items[index];
    return item ? nameOf(item, index) : 'รายการ';
  };
  const place = (itemId: string | number) => `ลำดับที่ ${indexOf(itemId) + 1} จาก ${total}`;

  const announcements: Announcements = {
    onDragStart({ active }) {
      hasMoved.current = false;
      return `ยก${name(active.id)} แล้ว ตอนนี้อยู่${place(active.id)}`;
    },
    onDragOver({ active, over }) {
      // The first is about the place it was lifted from, which has just been said.
      if (over?.id !== active.id) hasMoved.current = true;
      return over && hasMoved.current ? `อยู่${place(over.id)}` : undefined;
    },
    onDragEnd: ({ active, over }) =>
      `วาง${name(active.id)} แล้ว ที่${place(over ? over.id : active.id)}`,
    onDragCancel: ({ active }) => `ยกเลิกการย้าย ${name(active.id)} กลับไปอยู่${place(active.id)}`,
  };

  function move(from: number, to: number) {
    const item = items[from];
    if (!item || to < 0 || to >= total || from === to) return;
    onReorder(arrayMove(ids, from, to));
  }

  function step(index: number, by: -1 | 1) {
    const item = items[index];
    if (!item || index + by < 0 || index + by >= total) return;
    setMoved(`${nameOf(item, index)} ย้ายไปลำดับที่ ${index + by + 1} จาก ${total} แล้ว`);
    move(index, index + by);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    keepEscape(false);
    if (over) move(indexOf(active.id), indexOf(over.id));
  }

  return (
    <DndContext
      id={id}
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[upAndDown]}
      accessibility={{ announcements, screenReaderInstructions: { draggable: INSTRUCTIONS } }}
      onDragStart={() => {
        setMoved('');
        keepEscape(true);
      }}
      onDragEnd={onDragEnd}
      onDragCancel={() => keepEscape(false)}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={isDisabled}>
        <ul
          ref={ref}
          role="list"
          aria-label={label}
          tabIndex={-1}
          className="space-y-2 outline-none"
        >
          {items.map((item, index) => (
            <SortableItem
              key={item.id}
              id={item.id}
              name={nameOf(item, index)}
              isFirst={index === 0}
              isLast={index === total - 1}
              isDisabled={isDisabled}
              onStep={(by) => step(index, by)}
            >
              {(controls) => children(item, index, controls)}
            </SortableItem>
          ))}
        </ul>
      </SortableContext>
      <p aria-live="polite" className="sr-only">
        {moved}
      </p>
    </DndContext>
  );
}

function SortableItem({
  id,
  name,
  isFirst,
  isLast,
  isDisabled,
  onStep,
  children,
}: {
  id: string;
  name: string;
  isFirst: boolean;
  isLast: boolean;
  isDisabled: boolean;
  onStep: (by: -1 | 1) => void;
  children: (controls: { handle: ReactNode; moveButtons: ReactNode }) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, attributes: { roleDescription: 'รายการที่ย้ายได้' } });

  const handle = (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      disabled={isDisabled}
      aria-label={`ลากเพื่อย้าย ${name}`}
      className={cn(iconButton, 'cursor-grab touch-none active:cursor-grabbing')}
    >
      <GripVertical aria-hidden="true" className="size-5" />
    </button>
  );
  const moveButtons = (
    <>
      <button
        type="button"
        disabled={isDisabled}
        aria-disabled={isFirst || undefined}
        aria-label={`เลื่อนขึ้น ${name}`}
        onClick={() => onStep(-1)}
        className={iconButton}
      >
        <ArrowUp aria-hidden="true" className="size-5" />
      </button>
      <button
        type="button"
        disabled={isDisabled}
        aria-disabled={isLast || undefined}
        aria-label={`เลื่อนลง ${name}`}
        onClick={() => onStep(1)}
        className={iconButton}
      >
        <ArrowDown aria-hidden="true" className="size-5" />
      </button>
    </>
  );

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined,
        transition,
      }}
      className={cn(
        'relative rounded-xl border border-line bg-surface',
        isDragging && 'z-10 border-primary shadow-[0_6px_24px_rgb(23_37_61/0.24)]',
      )}
    >
      {children({ handle, moveButtons })}
    </li>
  );
}
