import { describe, expect, it } from 'vitest';

import { formatAddress, formatDistance, httpsUrl, lineUrl, telHref } from './contact';

describe('lineUrl', () => {
  it('opens an official account (an ID that starts with @)', () => {
    expect(lineUrl('@example-dorm')).toBe('https://line.me/R/ti/p/%40example-dorm');
  });

  it('opens a personal LINE ID', () => {
    expect(lineUrl('dorm.owner')).toBe('https://line.me/ti/p/~dorm.owner');
  });

  it('keeps an https link that was saved instead of an ID', () => {
    expect(lineUrl('https://lin.ee/AbC123')).toBe('https://lin.ee/AbC123');
  });

  it.each([null, undefined, '', '   ', 'http://lin.ee/AbC123', 'javascript:alert(1)'])(
    'gives no link for %j',
    (value) => {
      expect(lineUrl(value)).toBeNull();
    },
  );
});

describe('telHref', () => {
  it('dials the digits only', () => {
    expect(telHref('02-000 0000')).toBe('tel:020000000');
    expect(telHref('+66 81 234 5678')).toBe('tel:+66812345678');
  });

  it('gives no link without digits', () => {
    expect(telHref(null)).toBeNull();
    expect(telHref('-')).toBeNull();
  });
});

describe('httpsUrl', () => {
  it('accepts https only', () => {
    expect(httpsUrl('https://maps.google.com/?q=1')).toBe('https://maps.google.com/?q=1');
    expect(httpsUrl('http://maps.google.com')).toBeNull();
    expect(httpsUrl('not a url')).toBeNull();
    expect(httpsUrl(null)).toBeNull();
  });
});

describe('formatDistance', () => {
  it.each([
    [0, '0 ม.'],
    [50, '50 ม.'],
    [350, '350 ม.'],
    [999, '999 ม.'],
    [1000, '1 กม.'],
    [1200, '1.2 กม.'],
    [2500, '2.5 กม.'],
    [12_340, '12.3 กม.'],
  ])('shows %i m as "%s"', (metres, text) => {
    expect(formatDistance(metres)).toBe(text);
  });
});

describe('formatAddress', () => {
  it('joins the parts that are set, in postal order', () => {
    expect(
      formatAddress({
        line: '99/9 ซอยตัวอย่าง',
        subdistrict: 'ลาดยาว',
        district: 'จตุจักร',
        province: 'กรุงเทพมหานคร',
        postalCode: '10900',
      }),
    ).toBe('99/9 ซอยตัวอย่าง ลาดยาว จตุจักร กรุงเทพมหานคร 10900');
    expect(
      formatAddress({
        line: null,
        subdistrict: null,
        district: 'เมือง',
        province: 'เชียงใหม่',
        postalCode: null,
      }),
    ).toBe('เมือง เชียงใหม่');
  });

  it('is null when nothing is set', () => {
    expect(
      formatAddress({
        line: null,
        subdistrict: null,
        district: null,
        province: null,
        postalCode: null,
      }),
    ).toBeNull();
  });
});
