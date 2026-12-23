'use client';

import type { RoomsView } from '@tew-resident/shared/rooms-view';
import { CircleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useTransition,
} from 'react';

import { Button } from '@/components/ui/button';
import type { PublicRoomType } from '@/lib/api/public-types';
import { ROOMS_FILTER_KEYS, type RoomsFilters, roomsHref } from '@/lib/rooms-search';
import { cn } from '@/lib/utils';

/** How long to wait after the last keystroke in a price box before updating the rooms. */
export const PRICE_DEBOUNCE_MS = 500;

export interface RoomFiltersProps {
  types: readonly PublicRoomType[];
  /** The filters in the URL. */
  filters: RoomsFilters;
  /** The view named in the URL, kept when a filter changes. */
  view: RoomsView | null;
  /** Thai messages of a 400 VALIDATION answer, by query field. */
  errors?: Readonly<Record<string, string>> | undefined;
}

const controlClass =
  'h-11 w-full min-w-0 rounded-xl border border-control-border bg-surface px-3 text-[15px] text-ink aria-invalid:border-2 aria-invalid:border-cta';

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1 flex items-start gap-1 text-xs font-semibold text-ink">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-cta" />
      <span>{children}</span>
    </p>
  );
}

/** Puts `filters` into the controls. The floor and the view are hidden fields React keeps right. */
function fillForm(form: HTMLFormElement, filters: RoomsFilters): void {
  for (const control of form.elements) {
    if (control instanceof HTMLSelectElement) {
      control.value = filters.type ?? '';
      // A type the dorm does not have: "all types", as in the server HTML.
      if (control.selectedIndex < 0) control.value = '';
    } else if (control instanceof HTMLInputElement) {
      if (control.name === 'min' || control.name === 'max') {
        control.value = filters[control.name] ?? '';
      } else if (control.name === 'available') {
        control.checked = filters.available === '1';
      }
    }
  }
}

function readForm(form: HTMLFormElement): { filters: RoomsFilters; view: RoomsView | null } {
  const data = new FormData(form);
  const filters: RoomsFilters = {};
  for (const key of ROOMS_FILTER_KEYS) {
    const value = data.get(key);
    if (typeof value === 'string' && value.trim() !== '') filters[key] = value.trim();
  }
  const view = data.get('view');
  return { filters, view: view === 'plan' || view === 'photos' ? view : null };
}

/**
 * The filters of /rooms (AC-2): room type, price range in whole baht and "available only".
 * It is a plain GET form, so it works without JavaScript; with JavaScript a change updates the
 * URL at once (a typed price after a short pause) with `router.replace`. The floor chip and the
 * view ride along as hidden fields.
 *
 * The controls are uncontrolled, so what the visitor types is never overwritten by the form's own
 * URL update arriving late. When anything else changes the URL ("ล้างตัวกรอง", a floor chip, Back),
 * the controls are filled from it again.
 */
export function RoomFilters({ types, filters, view, errors = {} }: RoomFiltersProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const id = useId();
  const href = roomsHref(filters, view);
  const shownHref = useRef(href);
  /** URLs this form asked for that have not arrived yet, oldest first. */
  const requested = useRef<string[]>([]);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Layout effects: they run in the commit itself, before a timer can send another update.
  useLayoutEffect(() => {
    if (href === shownHref.current) return;
    shownHref.current = href;

    const own = requested.current.indexOf(href);
    if (own >= 0) {
      // An update may be skipped when a later one overtakes it, so drop the older ones too.
      requested.current = requested.current.slice(own + 1);
      return;
    }
    requested.current = [];
    clearTimeout(timer.current);
    if (formRef.current) fillForm(formRef.current, filters);
  }, [href, filters]);

  // Nothing is on its way any more: what has not arrived never will (a later update overtook it, or
  // it was the URL already shown). After the effect above, which needs the list for this commit.
  useLayoutEffect(() => {
    if (!pending) requested.current = [];
  }, [pending]);

  // A link to other filters ("ล้างตัวกรอง", a floor chip) wins over a price typed just before: on a
  // slow connection the pause would end first, and the late update would replace the navigation.
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (link?.pathname === '/rooms' && link.pathname + link.search !== href) {
        clearTimeout(timer.current);
      }
    }
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [href]);

  function apply() {
    clearTimeout(timer.current);
    const form = formRef.current;
    if (!form) return;
    const next = readForm(form);
    const nextHref = roomsHref(next.filters, next.view);
    requested.current.push(nextHref);
    startTransition(() => {
      router.replace(nextHref, { scroll: false });
    });
  }

  function applySoon() {
    clearTimeout(timer.current);
    timer.current = setTimeout(apply, PRICE_DEBOUNCE_MS);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    apply();
  }

  const errorId = (field: string) => `${id}-${field}-error`;
  const invalid = (field: string) =>
    errors[field] ? { 'aria-invalid': true, 'aria-describedby': errorId(field) } : {};
  // Errors of fields that have no control here (the floor comes from a chip).
  const otherErrors = Object.entries(errors).filter(
    ([field]) => !['type', 'min', 'max', 'available'].includes(field),
  );

  return (
    <form
      ref={formRef}
      role="search"
      aria-label="ตัวกรองห้อง"
      method="get"
      action="/rooms"
      onSubmit={onSubmit}
      className="grid grid-cols-2 gap-x-2.5 gap-y-3"
    >
      {view ? <input type="hidden" name="view" value={view} /> : null}
      {filters.floor ? <input type="hidden" name="floor" value={filters.floor} /> : null}

      <div className="col-span-2">
        <label htmlFor={`${id}-type`} className="mb-1 block text-sm font-semibold text-ink">
          ประเภทห้อง
        </label>
        <select
          id={`${id}-type`}
          name="type"
          defaultValue={filters.type ?? ''}
          onChange={apply}
          className={controlClass}
          {...invalid('type')}
        >
          <option value="">ทุกประเภท</option>
          {types.map((type) => (
            <option key={type.code} value={type.code}>
              {type.name}
            </option>
          ))}
        </select>
        {errors.type ? <FieldError id={errorId('type')}>{errors.type}</FieldError> : null}
      </div>

      {(['min', 'max'] as const).map((field) => (
        <div key={field} className="min-w-0">
          <label htmlFor={`${id}-${field}`} className="mb-1 block text-sm font-semibold text-ink">
            {field === 'min' ? 'ราคาต่ำสุด (บาท)' : 'ราคาสูงสุด (บาท)'}
          </label>
          <input
            id={`${id}-${field}`}
            name={field}
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            placeholder={field === 'min' ? 'เช่น 3000' : 'เช่น 5000'}
            defaultValue={filters[field] ?? ''}
            onChange={applySoon}
            className={cn(controlClass, 'placeholder:text-ink-muted')}
            {...invalid(field)}
          />
          {errors[field] ? <FieldError id={errorId(field)}>{errors[field]}</FieldError> : null}
        </div>
      ))}

      <div className="col-span-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-[15px] font-semibold text-ink">
            <input
              type="checkbox"
              name="available"
              value="1"
              defaultChecked={filters.available === '1'}
              onChange={apply}
              className="size-5 shrink-0 accent-primary"
              {...invalid('available')}
            />
            เฉพาะห้องว่าง
          </label>
          {errors.available ? (
            <FieldError id={errorId('available')}>{errors.available}</FieldError>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <span role="status" className="text-sm text-ink-muted">
            {pending ? 'กำลังอัปเดต…' : null}
          </span>
          <Button type="submit" variant="primary">
            ค้นหา
          </Button>
        </div>
      </div>

      {otherErrors.length > 0 ? (
        <div className="col-span-2">
          {otherErrors.map(([field, message]) => (
            <FieldError key={field} id={errorId(field)}>
              {message}
            </FieldError>
          ))}
        </div>
      ) : null}
    </form>
  );
}
