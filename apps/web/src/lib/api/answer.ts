import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import type { z } from 'zod';

import { ApiError, readApiError } from './error';

/** No answer came, in time or at all. The request may have been carried out all the same. */
export const networkError = () =>
  new ApiError(0, 'NETWORK', 'เชื่อมต่อกับระบบไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');

/** `data` of an answer of the API, or throws the ApiError that it is. */
export function readAnswer<Schema extends z.ZodType>(
  status: number,
  text: string,
  schema: Schema,
): z.output<Schema> {
  const answer = parseJson(text);
  if (status < 200 || status > 299) throw readApiError(status, answer);
  const parsed = dataEnvelope(schema).safeParse(answer);
  if (!parsed.success) throw readApiError(status, undefined);
  // The cast only names the type zod cannot infer for a generic schema.
  return (parsed.data as { data: z.output<Schema> }).data;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
