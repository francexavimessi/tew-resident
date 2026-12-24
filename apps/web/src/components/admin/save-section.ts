import { sendOnce } from '@/lib/api/send-once';

import { changedFields, isSame } from './changed-fields';

export interface Conflict<Saved> {
  now: Saved;
  names: string[];
}

export type SectionResult<Saved> =
  | { kind: 'saved'; saved: Saved }
  | { kind: 'unchanged' }
  /** Somebody else has changed these fields since the form was opened. Nothing was sent. */
  | ({ kind: 'conflict' } & Conflict<Saved>);

const of = (saved: object) => saved as Readonly<Record<string, unknown>>;

export interface SectionToSave<Values extends object, Saved extends object> {
  /** All fields of the form. */
  values: Values;
  /** What was saved when the form was opened. */
  base: Saved;
  read: () => Promise<Saved>;
  /** Sends these fields and nothing else; answers with everything as it is saved then. */
  write: (changes: Partial<Values>) => Promise<Saved>;
}

/**
 * Saves the fields of one form that were changed. The API keeps the last of two changes of the same
 * field and tells nobody, so this looks right before it sends. Two saves in the same moment can
 * still pass each other: only the API could prevent that.
 */
export async function saveSection<Values extends object, Saved extends object>({
  values,
  base,
  read,
  write,
}: SectionToSave<Values, Saved>): Promise<SectionResult<Saved>> {
  const wanted = changedFields(values, of(base));
  if (Object.keys(wanted).length === 0) return { kind: 'unchanged' };

  const now = await read();
  const left = changedFields(wanted, of(now)) as Partial<Values>;
  const names = Object.keys(left).filter((name) => !isSame(of(now)[name], of(base)[name]));
  if (names.length > 0) return { kind: 'conflict', now, names };
  if (Object.keys(left).length === 0) return { kind: 'saved', saved: now };

  const saved = await sendOnce(
    () => write(left),
    async () => {
      const after = await read();
      return Object.keys(changedFields(left, of(after))).length === 0 ? after : undefined;
    },
  );
  return { kind: 'saved', saved };
}

/** What a form wants to save, and over what. */
export interface Wanted<Values, Saved> {
  values: Values;
  base: Saved;
  /** Fields that a question has named already: the next one, if there is one, names them again. */
  named?: readonly string[];
}

/** The conflict to ask about, with the fields that were asked about before. */
export const withNamed = <Saved>(
  { now, names }: Conflict<Saved>,
  named: readonly string[] = [],
): Conflict<Saved> => ({ now, names: [...new Set([...named, ...names])] });

/**
 * What to save when somebody, asked about a conflict, wants their own values after all: those of
 * the form as it is now, not as it was when it was sent. What the other admin has saved is the new
 * base. A field changed since, that the question did not name, keeps the old one: if the other
 * admin has changed that too, it is one more conflict, and nothing is overwritten unseen.
 */
export function overConflict<Values extends object, Saved extends object>(
  values: Values,
  base: Saved,
  { now, names }: { now: Saved; names: readonly string[] },
): Wanted<Partial<Values>, Saved> {
  const only = <Item extends object>(item: Item, wanted: readonly string[]) =>
    Object.fromEntries(
      Object.entries(item).filter(([name]) => wanted.includes(name)),
    ) as Partial<Item>;
  const changed = Object.keys(changedFields(values, of(base)));
  const mine = only(values, [...names, ...changed]);
  // Typed the same meanwhile: nothing is left to overwrite.
  if (Object.keys(changedFields(mine, of(now))).length === 0) return { values, base };
  const unnamed = changed.filter((name) => !names.includes(name));
  return { values: mine, base: { ...now, ...only(base, unnamed) }, named: names };
}
