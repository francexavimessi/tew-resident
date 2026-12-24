'use client';

import {
  type Settings,
  type SettingsChanges,
  settingsSchema,
} from '@tew-resident/shared/schemas/settings';
import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { type FieldErrors, useApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';

import { changedFields } from './changed-fields';
import { ConfirmDialog } from './ConfirmDialog';
import { NO_NOTICE } from './ResultBar';
import { type Conflict, overConflict, saveSection, type Wanted, withNamed } from './save-section';
import { readSettings, useSettings, useUnsaved } from './settings-state';

type Name = keyof SettingsChanges;
type Values = Partial<SettingsChanges>;

/** How a field is called in a sentence, and how its value reads. */
export interface FieldText {
  label: string;
  show?: (value: never) => string;
}
export type FieldTexts = Readonly<Partial<Record<Name, FieldText>>>;

/** The value of a field as text. Nothing is "ไม่มี". */
export function valueText(texts: FieldTexts, name: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'ไม่มี';
  if (typeof value === 'boolean') return value ? 'เปิด' : 'ปิด';
  const show = texts[name as Name]?.show as ((value: unknown) => string) | undefined;
  if (show) return show(value);
  return typeof value === 'number' ? String(value) : (value as string);
}
export const labelOf = (texts: FieldTexts, name: string): string =>
  texts[name as Name]?.label ?? name;

export interface SettingsFormProps<Schema extends z.ZodType<Values>> {
  /** What is saved: "บันทึก<name>" is the button. */
  name: string;
  schema: Schema;
  texts: FieldTexts;
  /** For what is hard to undo: asks this, with what changes, before it saves. */
  question?: ((changes: Values, saved: Settings) => ReactNode) | undefined;
  /** The fields, uncontrolled, with `saved` as their defaults. */
  children: (form: { errors: FieldErrors; saved: Settings }) => ReactNode;
}

type Field = HTMLInputElement | HTMLTextAreaElement;
const fieldsOf = (form: HTMLFormElement): Field[] =>
  [...form.elements].filter(
    (field): field is Field =>
      field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement,
  );
const isEdited = (form: HTMLFormElement): boolean =>
  fieldsOf(form).some((field) =>
    field instanceof HTMLInputElement && field.type === 'checkbox'
      ? field.checked !== field.defaultChecked
      : field.value !== field.defaultValue,
  );
const valueOf = (field: Field): string | boolean =>
  field.type === 'checkbox' && field instanceof HTMLInputElement ? field.checked : field.value;
const valuesIn = (form: HTMLFormElement): ReadonlyMap<string, string | boolean> =>
  new Map(fieldsOf(form).map((field) => [field.name, valueOf(field)]));
/** Every field to its default, but those that are not as they were sent. */
function restart(form: HTMLFormElement, sent: ReadonlyMap<string, string | boolean> | null) {
  const typedOn = fieldsOf(form)
    .map((field) => [field, valueOf(field)] as const)
    .filter(([field, value]) => sent !== null && sent.get(field.name) !== value);
  form.reset();
  for (const [field, value] of typedOn) {
    if (typeof value === 'string') field.value = value;
    else if (field instanceof HTMLInputElement) field.checked = value;
  }
}

/**
 * Some of the settings, as one form with a button of its own (AC-31). It sends the fields that were
 * changed and nothing else. Newer settings show at once, but never in place of what somebody is
 * typing; if another admin has changed the same field meanwhile, it asks before it overwrites that.
 */
export function SettingsForm<Schema extends z.ZodType<Values>>({
  name,
  schema,
  texts,
  question,
  children,
}: SettingsFormProps<Schema>) {
  const { settings, onSettings, say } = useSettings();
  const [saved, setSaved] = useState(settings);
  const [isDirty, setDirty] = useState(false);
  if (!isDirty && saved !== settings) setSaved(settings);
  useUnsaved(name, isDirty);

  const [asked, setAsked] = useState<Wanted<Values, Settings> | null>(null);
  const [conflict, setConflict] = useState<Conflict<Settings> | null>(null);
  /** Set while the form is submitted to replace what another admin has saved. */
  const replaced = useRef<typeof conflict>(null);
  /** The fields as they were sent. One that is another by the time of the answer is typed on. */
  const sent = useRef<ReadonlyMap<string, string | boolean> | null>(null);

  async function save({ values, base, named }: Wanted<Values, Settings>) {
    setConflict(null);
    say(NO_NOTICE);
    const typed = form.props.ref.current && valuesIn(form.props.ref.current);
    const result = await saveSection({
      values,
      base,
      read: readSettings,
      write: (body) => apiRequest('PUT', '/api/admin/settings', { body, schema: settingsSchema }),
    });
    if (result.kind === 'conflict') {
      setConflict(withNamed(result, named));
      return;
    }
    if (result.kind === 'unchanged') {
      say({ message: `${name}: ยังไม่ได้แก้ไขอะไร` });
      return;
    }
    sent.current = typed;
    setSaved(result.saved);
    onSettings(result.saved);
    say({ message: `บันทึก${name}แล้ว` });
  }

  const form = useApiForm({
    schema,
    send: async (typed) => {
      const wanted: Wanted<Values, Settings> = replaced.current
        ? overConflict<Values, Settings>(typed, saved, replaced.current)
        : { values: typed, base: saved };
      const changes = changedFields(wanted.values, wanted.base);
      if (question && Object.keys(changes).length > 0) setAsked(wanted);
      else await save(wanted);
    },
  });
  const { ref } = form.props;

  // React has put the new defaults in the fields; reset() makes them the values.
  const shown = useRef(saved);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (shown.current !== saved) {
      shown.current = saved;
      restart(element, sent.current);
      sent.current = null;
    }
    setDirty(isEdited(element));
  }, [saved, ref]);

  function discard() {
    ref.current?.reset();
    form.clear();
    setConflict(null);
    setDirty(false);
    ref.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <form
        {...form.props}
        tabIndex={-1}
        aria-label={name}
        className="space-y-4 outline-none"
        onInput={(event) => setDirty(isEdited(event.currentTarget))}
      >
        {children({ errors: form.errors, saved })}
        <FormError error={form.error} />
        {conflict ? (
          <SettingsConflict
            {...conflict}
            texts={texts}
            onMine={() => {
              replaced.current = conflict;
              ref.current?.requestSubmit();
              replaced.current = null;
            }}
            onTheirs={() => {
              discard();
              onSettings(conflict.now);
            }}
          />
        ) : null}
        <div className="space-y-2">
          {isDirty ? <p className="text-sm font-semibold text-ink">มีการแก้ไขที่ยังไม่ได้บันทึก</p> : null}
          <SubmitButton form={form} sendingLabel="กำลังบันทึก…" className="sm:w-auto">
            บันทึก{name}
          </SubmitButton>
          {isDirty && !form.isSending ? (
            <Button type="button" variant="ghost" className="w-full sm:w-auto" onClick={discard}>
              ยกเลิกการแก้ไข
            </Button>
          ) : null}
        </div>
      </form>
      <ConfirmDialog
        isOpen={asked !== null}
        title="ตรวจอีกครั้งก่อนบันทึก"
        confirmLabel="ถูกต้อง บันทึก"
        closeLabel="กลับไปแก้"
        onClose={() => setAsked(null)}
        onConfirm={async () => {
          if (asked) await save(asked);
          setAsked(null);
        }}
      >
        {asked ? question?.(changedFields(asked.values, asked.base), asked.base) : null}
      </ConfirmDialog>
    </>
  );
}

function SettingsConflict({
  now,
  names,
  texts,
  onMine,
  onTheirs,
}: {
  now: Settings;
  names: string[];
  texts: FieldTexts;
  onMine: () => void;
  onTheirs: () => void;
}) {
  return (
    <ConflictBox
      items={names.map((name) => ({
        label: labelOf(texts, name),
        value: valueText(texts, name, now[name as Name]),
      }))}
      onMine={onMine}
      onTheirs={onTheirs}
    />
  );
}

/** Another admin was faster. Nothing is saved until one of the two is chosen. */
export function ConflictBox({
  items,
  onMine,
  onTheirs,
}: {
  items: readonly { label: string; value: string }[];
  onMine: () => void;
  onTheirs: () => void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      role="alert"
      aria-labelledby={id}
      tabIndex={-1}
      className="space-y-2 rounded-xl border-2 border-cta bg-surface px-3 py-2.5 text-sm text-ink outline-none"
    >
      <p id={id} className="flex gap-2 font-semibold">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cta" />
        มีแอดมินคนอื่นเพิ่งแก้ช่องเดียวกัน จึงยังไม่ได้บันทึก
      </p>
      <p>ค่าที่บันทึกอยู่ตอนนี้</p>
      <ul className="list-disc space-y-1 pl-5">
        {items.map(({ label, value }) => (
          <li key={label} className="break-words whitespace-pre-line">
            {label}: {value}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onMine}>
          บันทึกของฉันแทน
        </Button>
        <Button type="button" variant="secondary" onClick={onTheirs}>
          ใช้ค่าล่าสุด ทิ้งที่ฉันแก้
        </Button>
      </div>
    </div>
  );
}
