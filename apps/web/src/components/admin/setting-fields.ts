import { z } from 'zod';

/** Fields of the settings as people type them. The rules are those of the API. */

/** A whole number. Anything else, and nothing, gets the message of `schema`. */
export const typedWhole = <Schema extends z.ZodType>(schema: Schema) =>
  z
    .string()
    .transform((typed) => typed.replace(/[\s,]/g, ''))
    .transform((digits) => (/^\d{1,9}$/.test(digits) ? Number(digits) : Number.NaN))
    .pipe(schema as unknown as z.ZodType<z.output<Schema>, number>);

/** A SwitchField: a checkbox that is not ticked sends nothing. */
export const switchedOn = z
  .string()
  .optional()
  .transform((value) => value !== undefined);

const GEO = 'กรุณากรอกละติจูด แล้วตามด้วยลองจิจูด คั่นด้วยจุลภาค เช่น 13.756300, 100.501800';
const DECIMAL = String.raw`-?\d{1,3}(?:\.\d+)?`;
const POSITION = new RegExp(`^\\(?(${DECIMAL})\\s*[, ]\\s*(${DECIMAL})\\)?$`);
const rounded = (degrees: number) => Number(degrees.toFixed(6));

/** "13.7563, 100.5018", as Google Maps copies it: both numbers or none. */
export const positionSchema = z.string().transform((typed, context) => {
  const text = typed.trim();
  if (text === '') return { geoLat: null, geoLng: null };
  const [, first, second] = POSITION.exec(text) ?? [];
  const [geoLat, geoLng] = [Number(first), Number(second)];
  if (Math.abs(geoLat) <= 90 && Math.abs(geoLng) <= 180) {
    return { geoLat: rounded(geoLat), geoLng: rounded(geoLng) };
  }
  context.addIssue({ code: 'custom', message: GEO });
  return z.NEVER;
});

/** 0812345678 as 081-234-5678, so that a wrong digit is easier to see. */
export function groupPromptpay(id: string): string {
  if (/^\d{10}$/.test(id)) return id.replace(/(...)(...)(....)/, '$1-$2-$3');
  if (/^\d{13}$/.test(id)) return id.replace(/(.)(....)(.....)(..)(.)/, '$1-$2-$3-$4-$5');
  return id.replace(/(.{4})(?=.)/g, '$1-');
}
