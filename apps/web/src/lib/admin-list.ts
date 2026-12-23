/** What the address of a list in the back office says: `?status=&page=`. Anybody can type it. */

type Param = string | string[] | undefined;

/** The page, from 1. Anything else in the address is the first page. */
export const pageParam = (value: Param): number =>
  typeof value === 'string' && /^[1-9]\d{0,3}$/.test(value) ? Number(value) : 1;

/** One of `choices`, or undefined. */
export const choiceParam = <const Choice extends string>(
  value: Param,
  choices: readonly Choice[],
): Choice | undefined => choices.find((choice) => choice === value);

/** The address of a list; also the query for the API. */
export function listHref(
  path: string,
  { status, page = 1 }: { status?: string | undefined; page?: number },
): string {
  const query = new URLSearchParams();
  if (status) query.set('status', status);
  if (page > 1) query.set('page', String(page));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
