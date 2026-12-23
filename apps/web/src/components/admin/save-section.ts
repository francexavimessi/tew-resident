import { sendOnce } from '@/lib/api/send-once';

import { changedFields, isSame } from './changed-fields';

export type SectionResult<Saved> =
  | { kind: 'saved'; saved: Saved }
  | { kind: 'unchanged' }
  /** Somebody else has changed these fields since the form was opened. Nothing was sent. */
  | { kind: 'conflict'; now: Saved; names: string[] };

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
  const of = (saved: Saved) => saved as Readonly<Record<string, unknown>>;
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
