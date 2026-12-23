import { describe, expect, it } from 'vitest';

import { changesSchema, clearable, lineSchema, parseHttpsUrl, textSchema } from './fields';
import { settingsChangesSchema } from './settings';

describe('parseHttpsUrl', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    [' HTTPS://Example.com ', 'https://example.com/'],
    ['http://example.com', null],
    ['https:', null],
    ['https://', null],
    ['javascript:alert(1)//https://example.com', null],
    ['data:text/html,https://example.com', null],
    ['https://user:pass@example.com', null],
    ['//example.com', null],
    ['example.com', null],
    [`https://example.com/${'a'.repeat(2000)}`, null],
  ])('%j → %j', (typed, expected) => {
    expect(parseHttpsUrl(typed)).toBe(expected);
  });
});

describe('texts', () => {
  it('keeps markup as text and only plain line breaks', () => {
    expect(textSchema(100).parse(' <b>ก</b>\r\nข\rค ')).toBe('<b>ก</b>\nข\nค');
    expect(lineSchema(100).safeParse('ก\nข').success).toBe(false);
    expect(textSchema(100).safeParse('ก\u0000').success).toBe(false);
  });
});

describe('changesSchema', () => {
  const schema = changesSchema({ name: lineSchema(5), note: clearable(lineSchema(5)) });

  it('tells a cleared field from one that was not sent', () => {
    expect(schema.parse({ note: ' ' })).toEqual({ note: null });
    expect(schema.parse({ name: 'ก' })).toEqual({ name: 'ก' });
    expect(Object.keys(settingsChangesSchema.parse({ holdHours: 5 }))).toEqual(['holdHours']);
  });

  it.each([{}, { name: undefined }, { other: 1 }, { name: null }, { name: 'ยาวเกินไป' }, null])(
    'refuses %j in Thai',
    (body) => {
      const { error } = schema.safeParse(body);
      expect(error?.issues[0]?.message).toMatch(/[฀-๿]/);
    },
  );
});
