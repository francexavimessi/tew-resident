/** The same for a list whose order means nothing, such as the ids of chosen tags. */
const comparable = (value: unknown) =>
  JSON.stringify(Array.isArray(value) ? [...(value as string[])].sort() : value);

/** What of a form differs from what is saved: only that is sent, so nothing else is overwritten. */
export function changedFields<Values extends object>(
  values: Values,
  saved: Readonly<Record<string, unknown>>,
): Partial<Values> {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => comparable(value) !== comparable(saved[key])),
  ) as Partial<Values>;
}
