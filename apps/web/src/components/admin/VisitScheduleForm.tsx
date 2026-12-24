'use client';

import {
  adminVisitScheduleSchema,
  VISIT_CAPACITY,
  VISIT_HORIZON_DAYS,
  VISIT_SLOT_MINUTES,
  visitScheduleChangesSchema,
} from '@tew-resident/shared/schemas/visits';
import type { AdminVisitSchedule } from '@tew-resident/shared/schemas/visits';
import {
  addDays,
  bangkokDayOf,
  rangeShorterThanSlot,
  type VisitSchedule,
  visitSlots,
  weekdayOf,
} from '@tew-resident/shared/visit-slots';
import { CalendarX2, Plus, Trash2, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { FieldError, SwitchField, TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { type ApiError, toApiError } from '@/lib/api/error';
import { serverOffset } from '@/lib/server-clock';
import { dateOf, longDay, slotTime, slotWhen, WEEKDAYS } from '@/lib/visit-options';

import { changedFields } from './changed-fields';
import { NO_NOTICE } from './ResultBar';
import { type Conflict, overConflict, saveSection, type Wanted, withNamed } from './save-section';
import { useSettings, useUnsaved } from './settings-state';
import { ConflictBox } from './SettingsForm';
import { SCHEDULE_ISSUE_TH } from './VisitDetailSheet';

const PATH = '/api/admin/settings/visit-schedule';
const NAME = 'ตารางรับนัด';
const readSchedule = () => apiRequest('GET', PATH, { schema: adminVisitScheduleSchema });
const PREVIEW_DAYS = 7;
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
const weekdayName = (weekday: number) => WEEKDAYS[weekday] ?? '';

/** The schedule as it is typed. The keys are only for React. */
interface Draft {
  visitsEnabled: boolean;
  slotMinutes: string;
  capacityPerSlot: string;
  horizonDays: string;
  hours: { key: number; weekday: number; startTime: string; endTime: string }[];
  closures: { key: number; date: string; note: string }[];
}
type Range = Draft['hours'][number];
type Closure = Draft['closures'][number];

let lastKey = 0;
const newKey = () => (lastKey += 1);

const draftOf = (saved: AdminVisitSchedule): Draft => ({
  visitsEnabled: saved.visitsEnabled,
  slotMinutes: String(saved.slotMinutes),
  capacityPerSlot: String(saved.capacityPerSlot),
  horizonDays: String(saved.horizonDays),
  hours: saved.hours.map((range) => ({ ...range, key: newKey() })),
  closures: saved.closures.map(({ date, note }) => ({ date, note: note ?? '', key: newKey() })),
});

const numberOf = (typed: string) => (/^\d{1,4}$/.test(typed.trim()) ? Number(typed) : Number.NaN);
/** For the API, in the order of the draft: the paths of its messages count on that. */
const valuesOf = (draft: Draft) => ({
  visitsEnabled: draft.visitsEnabled,
  slotMinutes: numberOf(draft.slotMinutes),
  capacityPerSlot: numberOf(draft.capacityPerSlot),
  horizonDays: numberOf(draft.horizonDays),
  hours: draft.hours.map(({ weekday, startTime, endTime }) => ({ weekday, startTime, endTime })),
  closures: draft.closures.map(({ date, note }) => ({ date, note })),
});

/** In the order in which the API answers them, so that the same schedule compares as the same. */
const inOrder = (schedule: VisitSchedule): VisitSchedule => ({
  ...schedule,
  hours: [...schedule.hours].sort(
    (a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime),
  ),
  closures: [...schedule.closures].sort((a, b) => a.date.localeCompare(b.date)),
});

type Errors = ReadonlyMap<string, string>;
/** By the rules of the API. The messages are by path, such as `hours.3.endTime`. */
function check(draft: Draft): { schedule: VisitSchedule | null; errors: Errors } {
  const parsed = visitScheduleChangesSchema.safeParse(valuesOf(draft));
  const errors = new Map<string, string>();
  if (!parsed.success) {
    for (const { path, message } of parsed.error.issues) {
      const key = path.join('.');
      if (!errors.has(key)) errors.set(key, message);
    }
    return { schedule: null, errors };
  }
  const schedule = parsed.data as VisitSchedule;
  schedule.hours.forEach((range, index) => {
    if (rangeShorterThanSlot({ hours: [range], slotMinutes: schedule.slotMinutes })) {
      errors.set(`hours.${index}`, `ช่วงนี้สั้นกว่า 1 รอบ (${schedule.slotMinutes} นาที) จึงไม่มีรอบให้เลือก`);
    }
  });
  return { schedule: errors.size > 0 ? null : inOrder(schedule), errors };
}

const LABELS: Readonly<Record<string, string>> = {
  visitsEnabled: 'รับนัดดูห้อง',
  slotMinutes: 'ความยาวแต่ละรอบ (นาที)',
  capacityPerSlot: 'จำนวนนัดต่อรอบ',
  horizonDays: 'เปิดให้นัดล่วงหน้า (วัน)',
  hours: 'วันและเวลา',
  closures: 'วันหยุด',
};
function textOf(saved: AdminVisitSchedule, name: string): string {
  if (name === 'visitsEnabled') return saved.visitsEnabled ? 'เปิด' : 'ปิด';
  if (name === 'hours') {
    return (
      saved.hours
        .map(({ weekday, startTime, endTime }) => `${weekdayName(weekday)} ${startTime}–${endTime}`)
        .join(', ') || 'ไม่มี'
    );
  }
  if (name === 'closures') {
    return saved.closures.map(({ date }) => dateOf(date)).join(', ') || 'ไม่มี';
  }
  return String(saved[name as 'slotMinutes']);
}

export interface VisitScheduleFormProps {
  /** GET /api/admin/settings/visit-schedule */
  schedule: AdminVisitSchedule;
  /** The clock of the server when the page was made. */
  serverNow: number;
}

/** When people can come to see a room (AC-54), with the slots they will be offered. */
export function VisitScheduleForm({ schedule: fromPage, serverNow }: VisitScheduleFormProps) {
  const { onChanged, say } = useSettings();
  const [lastPage, setLastPage] = useState(fromPage);
  const [latest, setLatest] = useState(fromPage);
  if (lastPage !== fromPage) {
    setLastPage(fromPage);
    setLatest(fromPage);
  }
  /** What the draft was made from. */
  const [base, setBase] = useState(latest);
  const [draft, setDraft] = useState(() => draftOf(latest));
  const isDirty = useMemo(() => {
    const of = (typed: Draft) => {
      const values = valuesOf(typed);
      return JSON.stringify([inOrder(values), typed.hours.length]);
    };
    return of(draft) !== of(draftOf(base));
  }, [draft, base]);
  if (!isDirty && base !== latest) {
    setBase(latest);
    setDraft(draftOf(latest));
  }
  useUnsaved(NAME, isDirty);

  const { schedule, errors } = useMemo(() => check(draft), [draft]);
  /** Before the first try nobody is told about what is only not filled in yet. */
  const [hasTried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [conflict, setConflict] = useState<Conflict<AdminVisitSchedule> | null>(null);
  const [isSending, setSending] = useState(false);
  const isBusy = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  const now = useNow(serverNow);
  const today = bangkokDayOf(new Date(now));

  const change = (part: Partial<Draft>) => setDraft((before) => ({ ...before, ...part }));

  function start(saved: AdminVisitSchedule) {
    setBase(saved);
    setLatest(saved);
    setDraft(draftOf(saved));
    setTried(false);
    setError(null);
    setConflict(null);
  }

  /** `replaced`: what another admin has saved, and this is to be saved over it. */
  async function save(replaced: typeof conflict = null) {
    if (isBusy.current) return;
    if (!schedule) {
      flushSync(() => setTried(true));
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    const wanted: Wanted<Partial<VisitSchedule>, AdminVisitSchedule> = replaced
      ? overConflict<VisitSchedule, AdminVisitSchedule>(schedule, base, replaced)
      : { values: schedule, base };
    isBusy.current = true;
    say(NO_NOTICE);
    setSending(true);
    setError(null);
    setConflict(null);
    try {
      const result = await saveSection<Partial<VisitSchedule>, AdminVisitSchedule>({
        values: wanted.values,
        base: wanted.base,
        read: readSchedule,
        write: (body) => apiRequest('PUT', PATH, { body, schema: adminVisitScheduleSchema }),
      });
      if (result.kind === 'conflict') {
        setConflict(withNamed(result, wanted.named));
      } else if (result.kind === 'unchanged') {
        say({ message: `${NAME}: ยังไม่ได้แก้ไขอะไร` });
      } else {
        const { saved } = result;
        setBase(saved);
        setLatest(saved);
        setTried(false);
        // What was typed on meanwhile stays.
        setDraft((current) => ({ ...draftOf(saved), ...changedFields(current, { ...draft }) }));
        const count = saved.affectedVisits.length;
        say({
          message: `บันทึก${NAME}แล้ว${count > 0 ? ` แต่มี ${count} นัดที่ไม่ตรงกับตาราง ดูรายการในแท็บนี้` : ''}`,
        });
        onChanged();
      }
    } catch (failure) {
      setError(toApiError(failure));
    } finally {
      isBusy.current = false;
      setSending(false);
    }
  }

  const numberField = (
    name: 'slotMinutes' | 'capacityPerSlot' | 'horizonDays',
    { min, max }: { min: number; max: number },
    hint: string,
  ) => (
    <TextField
      name={name}
      label={LABELS[name] ?? name}
      inputMode="numeric"
      autoComplete="off"
      value={draft[name]}
      onChange={(event) => change({ [name]: event.target.value })}
      hint={`${hint} ใส่ได้ ${min}–${max}`}
      error={hasTried ? errors.get(name) : undefined}
    />
  );

  return (
    <form
      ref={form}
      noValidate
      aria-label={NAME}
      className="space-y-6"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void save();
      }}
    >
      <AffectedVisits visits={latest.affectedVisits} />
      <SwitchField
        name="visitsEnabled"
        label="เปิดรับนัดดูห้อง"
        checked={draft.visitsEnabled}
        onChange={(visitsEnabled) => change({ visitsEnabled })}
        hint={<p>เมื่อปิด ลูกค้านัดใหม่ไม่ได้ แต่นัดเดิมยังอยู่ เวลาที่ตั้งไว้ไม่หาย</p>}
      />

      <Section title="วันและเวลาที่รับนัด" hint="วันที่ไม่มีช่วงเวลาคือไม่รับนัด">
        <div className="divide-y divide-line rounded-2xl border border-line bg-surface">
          {MONDAY_FIRST.map((weekday) => (
            <DayHours
              key={weekday}
              weekday={weekday}
              hours={draft.hours}
              errors={errors}
              hasTried={hasTried}
              onChange={(hours) => change({ hours })}
            />
          ))}
        </div>
        {errors.has('hours') ? (
          <FieldError id={`${NAME}-hours`}>{errors.get('hours')}</FieldError>
        ) : null}
      </Section>

      <Section title="รอบนัด">
        <div className="grid gap-4 sm:grid-cols-3">
          {numberField('slotMinutes', VISIT_SLOT_MINUTES, 'เช่น 30')}
          {numberField('capacityPerSlot', VISIT_CAPACITY, 'รับกี่นัดในเวลาเดียวกัน')}
          {numberField('horizonDays', VISIT_HORIZON_DAYS, 'นับจากวันนี้')}
        </div>
      </Section>

      <Closures
        closures={draft.closures}
        today={today}
        errors={errors}
        hasTried={hasTried}
        onChange={(closures) => change({ closures })}
      />

      <Preview schedule={schedule} now={now} today={today} />

      <FormError error={error} />
      {conflict ? (
        <ConflictBox
          items={conflict.names.map((name) => ({
            label: LABELS[name] ?? name,
            value: textOf(conflict.now, name),
          }))}
          onMine={() => void save(conflict)}
          onTheirs={() => start(conflict.now)}
        />
      ) : null}
      <div className="space-y-2">
        {isDirty ? <p className="text-sm font-semibold text-ink">มีการแก้ไขที่ยังไม่ได้บันทึก</p> : null}
        <Button
          type="submit"
          size="lg"
          aria-disabled={isSending || undefined}
          className="w-full aria-disabled:opacity-60 sm:w-auto"
        >
          {isSending ? 'กำลังบันทึก…' : `บันทึก${NAME}`}
        </Button>
        {isDirty && !isSending ? (
          <Button
            type="button"
            variant="ghost"
            className="w-full sm:w-auto"
            onClick={() => {
              start(latest);
              form.current?.querySelector('input')?.focus({ preventScroll: true });
            }}
          >
            ยกเลิกการแก้ไข
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** The time of the server, a minute at a time. */
function useNow(serverNow: number): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const offset = serverOffset(serverNow);
    const timer = setInterval(() => setNow(Date.now() + offset), 60_000);
    return () => clearInterval(timer);
  }, [serverNow]);
  return Math.max(now, serverNow);
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="font-semibold text-ink">
        {title}
      </h3>
      {hint ? <p className="text-sm text-ink-muted">{hint}</p> : null}
      {children}
    </section>
  );
}

const smallInput =
  'h-11 min-w-0 rounded-xl border border-control-border bg-surface px-2 text-base text-ink aria-invalid:border-2 aria-invalid:border-cta';
const iconButton =
  'flex size-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-primary-tint hover:text-ink';

/** The ranges of one weekday. `hours` are those of the whole week, as the messages count them. */
function DayHours({
  weekday,
  hours,
  errors,
  hasTried,
  onChange,
}: {
  weekday: number;
  hours: readonly Range[];
  errors: Errors;
  hasTried: boolean;
  onChange: (hours: Range[]) => void;
}) {
  const id = useId();
  const name = weekdayName(weekday);
  const mine = hours
    .map((range, index) => ({ range, index }))
    .filter(({ range }) => range.weekday === weekday);
  const set = (key: number, part: Partial<Range>) =>
    onChange(hours.map((range) => (range.key === key ? { ...range, ...part } : range)));

  return (
    <div role="group" aria-labelledby={id} className="px-3 py-3 sm:flex sm:gap-4 sm:px-4">
      <p id={id} className="mb-1 font-semibold text-ink sm:mb-0 sm:w-24 sm:pt-2.5">
        {name}
      </p>
      <div className="min-w-0 flex-1 space-y-2">
        {mine.length === 0 ? (
          <p className="text-sm text-ink-muted sm:pt-2.5">ไม่รับนัด</p>
        ) : (
          mine.map(({ range, index }, position) => {
            const { key, startTime, endTime } = range;
            const isFilledIn = startTime !== '' && endTime !== '';
            const message =
              hasTried || isFilledIn
                ? (errors.get(`hours.${index}`) ??
                  errors.get(`hours.${index}.startTime`) ??
                  errors.get(`hours.${index}.endTime`))
                : undefined;
            const control = {
              type: 'time',
              className: `${smallInput} w-full max-w-32`,
              'aria-invalid': message ? true : undefined,
              'aria-describedby': message ? `${id}-${key}` : undefined,
            } as const;
            const label = `${name} ช่วงที่ ${position + 1}`;
            return (
              <div key={key}>
                <div className="flex items-center gap-2">
                  <input
                    {...control}
                    aria-label={`${label} เริ่ม`}
                    value={startTime}
                    onChange={(event) => set(key, { startTime: event.target.value })}
                  />
                  <span aria-hidden="true" className="shrink-0 text-sm text-ink-muted">
                    ถึง
                  </span>
                  <input
                    {...control}
                    aria-label={`${label} ถึง`}
                    value={endTime}
                    onChange={(event) => set(key, { endTime: event.target.value })}
                  />
                  <button
                    type="button"
                    className={iconButton}
                    onClick={() => onChange(hours.filter((other) => other.key !== key))}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                    <span className="sr-only">ลบ {label}</span>
                  </button>
                </div>
                {message ? <FieldError id={`${id}-${key}`}>{message}</FieldError> : null}
              </div>
            );
          })
        )}
        <div className="flex flex-wrap gap-x-1">
          <Button
            type="button"
            variant="ghost"
            className="px-3 text-sm"
            onClick={() =>
              onChange([...hours, { key: newKey(), weekday, startTime: '', endTime: '' }])
            }
          >
            <Plus aria-hidden="true" />
            เพิ่มช่วงเวลา
          </Button>
          {mine.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              className="px-3 text-sm"
              aria-label={`ใช้เวลานี้กับทุกวัน (${name})`}
              onClick={() =>
                onChange(
                  MONDAY_FIRST.flatMap((day) =>
                    day === weekday
                      ? mine.map(({ range }) => range)
                      : mine.map(({ range }) => ({ ...range, weekday: day, key: newKey() })),
                  ),
                )
              }
            >
              ใช้เวลานี้กับทุกวัน
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Closures({
  closures,
  today,
  errors,
  hasTried,
  onChange,
}: {
  closures: readonly Closure[];
  today: string;
  errors: Errors;
  hasTried: boolean;
  onChange: (closures: Closure[]) => void;
}) {
  const id = useId();
  // Those that are over stay as they are; the API replaces the list as a whole.
  const shown = closures
    .map((closure, index) => ({ closure, index }))
    .filter(({ closure }) => closure.date === '' || closure.date >= today);
  const over = closures.length - shown.length;
  const set = (key: number, part: Partial<Closure>) =>
    onChange(closures.map((item) => (item.key === key ? { ...item, ...part } : item)));
  return (
    <Section title="วันหยุด" hint="วันที่ไม่รับนัด แม้จะตรงกับวันและเวลาด้านบน">
      <ul role="list" className="space-y-3">
        {shown.map(({ closure: { key, date, note }, index }, position) => {
          const message =
            hasTried || date !== ''
              ? (errors.get(`closures.${index}.date`) ?? errors.get(`closures.${index}.note`))
              : undefined;
          const label = `วันหยุดที่ ${position + 1}`;
          return (
            <li key={key}>
              <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <input
                  type="date"
                  aria-label={label}
                  min={today}
                  value={date}
                  aria-invalid={message ? true : undefined}
                  aria-describedby={message ? `${id}-${key}` : undefined}
                  className={`${smallInput} w-44 flex-1 sm:flex-none`}
                  onChange={(event) => set(key, { date: event.target.value })}
                />
                <button
                  type="button"
                  className={`${iconButton} sm:order-last`}
                  onClick={() => onChange(closures.filter((other) => other.key !== key))}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  <span className="sr-only">ลบ{label}</span>
                </button>
                <input
                  type="text"
                  aria-label={`หมายเหตุของ${label}`}
                  placeholder="หมายเหตุ เช่น ปีใหม่"
                  autoComplete="off"
                  maxLength={100}
                  value={note}
                  className={`${smallInput} w-full sm:flex-1`}
                  onChange={(event) => set(key, { note: event.target.value })}
                />
              </div>
              {message ? <FieldError id={`${id}-${key}`}>{message}</FieldError> : null}
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="secondary"
        onClick={() => onChange([...closures, { key: newKey(), date: '', note: '' }])}
      >
        <Plus aria-hidden="true" />
        เพิ่มวันหยุด
      </Button>
      {over > 0 ? (
        <p className="text-sm text-ink-muted">มีวันหยุดที่ผ่านไปแล้ว {over} วัน ไม่แสดงในรายการนี้</p>
      ) : null}
    </Section>
  );
}

/** The very slots that /visit offers with this schedule, made by the function that the API uses. */
function Preview({
  schedule,
  now,
  today,
}: {
  schedule: VisitSchedule | null;
  now: number;
  today: string;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="space-y-2 rounded-2xl border border-line bg-ground p-4 text-sm text-ink"
    >
      <h3 id={id} className="text-base font-semibold">
        ตัวอย่าง 7 วันข้างหน้า
      </h3>
      <p className="text-ink-muted">รอบที่ลูกค้าจะเห็นเมื่อบันทึกแล้ว รอบที่มีคนนัดเต็มจะเลือกไม่ได้</p>
      {schedule === null ? (
        <p className="font-semibold">แก้เวลาที่ผิดก่อน แล้วตัวอย่างจะแสดงอีกครั้ง</p>
      ) : schedule.visitsEnabled ? (
        <ul role="list" className="divide-y divide-line">
          {Array.from({ length: PREVIEW_DAYS }, (_, index) => addDays(today, index)).map((day) => {
            const slots = visitSlots(schedule, new Date(now), { from: day, to: day });
            return (
              <li key={day} className="gap-4 py-2 sm:flex">
                <p className="shrink-0 font-semibold sm:w-44">
                  {day === today ? `วันนี้ ${longDay(day)}` : longDay(day)}
                </p>
                {slots.length > 0 ? (
                  <p className="min-w-0 tabular-nums [word-spacing:0.5rem]">
                    {slots.map(({ startsAt }) => slotTime(startsAt.toISOString())).join(' ')}
                  </p>
                ) : (
                  <p className="text-ink-muted">{whyNone(schedule, day, today)}</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="font-semibold">ปิดรับนัดอยู่ ลูกค้าจะเลือกรอบไม่ได้เลย</p>
      )}
    </section>
  );
}

function whyNone(schedule: VisitSchedule, day: string, today: string): string {
  const closure = schedule.closures.find(({ date }) => date === day);
  if (closure) return closure.note ? `วันหยุด: ${closure.note}` : 'วันหยุด';
  if (day > addDays(today, schedule.horizonDays)) return 'เกินจำนวนวันที่เปิดให้นัดล่วงหน้า';
  if (!schedule.hours.some(({ weekday }) => weekday === weekdayOf(day))) {
    return 'ไม่ได้ตั้งเวลารับนัดของวันนี้';
  }
  return 'ไม่เหลือรอบแล้ว';
}

/** Upcoming visits that the saved schedule has no room for. They stay until an admin decides. */
function AffectedVisits({ visits }: { visits: AdminVisitSchedule['affectedVisits'] }) {
  const id = useId();
  if (visits.length === 0) return null;
  return (
    <section
      aria-labelledby={id}
      className="space-y-2 rounded-2xl border-2 border-cta bg-surface p-4 text-sm text-ink"
    >
      <h3 id={id} className="flex gap-2 text-base font-semibold">
        <TriangleAlert aria-hidden="true" className="mt-1 size-4 shrink-0 text-cta" />
        นัดที่ไม่ตรงกับตารางที่บันทึกไว้ ({visits.length})
      </h3>
      <p>นัดเหล่านี้ยังอยู่เหมือนเดิม และลูกค้ายังไม่รู้ ถ้าไม่สะดวก ให้เปิดนัดแล้วเลื่อนหรือยกเลิก</p>
      <ul role="list" className="divide-y divide-line">
        {visits.map((visit) => (
          <li key={visit.id} className="flex items-start gap-2 py-1">
            <CalendarX2 aria-hidden="true" className="mt-3.5 size-4 shrink-0 text-ink-muted" />
            <div className="min-w-0">
              <Link
                href={`/admin/visits?id=${visit.id}`}
                prefetch={false}
                className="inline-flex min-h-11 items-center font-semibold break-words text-primary underline"
              >
                {slotWhen(visit.startsAt)} · {visit.contactName}
              </Link>
              <p className="text-ink-muted">{SCHEDULE_ISSUE_TH[visit.issue]}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
