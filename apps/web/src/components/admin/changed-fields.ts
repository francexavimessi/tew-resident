/** The same for a list whose order means nothing, such as the ids of chosen tags. */
const comparable = (value: unknown) =>
  JSON.stringify(
    Array.isArray(value) && value.every((item) => typeof item === 'string')
      ? [...value].sort()
      : value,
  );

export const isSame = (a: unknown, b: unknown): boolean => comparable(a) === comparable(b);

/** What of a form differs from what is saved: only that is sent, so nothing else is overwritten. */
export function changedFields<Values extends object>(
  values: Values,
  saved: Readonly<Record<string, unknown>>,
): Partial<Values> {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => !isSame(value, saved[key])),
  ) as Partial<Values>;
}
