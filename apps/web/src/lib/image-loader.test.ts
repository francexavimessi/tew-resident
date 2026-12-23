import { describe, expect, it } from 'vitest';

import mediaImageLoader, { MEDIA_VARIANT_WIDTHS } from './image-loader';

const load = (src: string, width: number) => mediaImageLoader({ src, width });

describe('mediaImageLoader', () => {
  it('has the three variants the API stores', () => {
    expect(MEDIA_VARIANT_WIDTHS).toEqual([480, 960, 1600]);
  });

  it('picks the smallest variant that is at least as wide as requested', () => {
    expect(load('/media/abc', 500)).toBe('/media/abc/w960');
    expect(load('/media/abc', 480)).toBe('/media/abc/w480');
    expect(load('/media/abc', 32)).toBe('/media/abc/w480');
    expect(load('/media/abc', 481)).toBe('/media/abc/w960');
    expect(load('/media/abc', 960)).toBe('/media/abc/w960');
    expect(load('/media/abc', 1080)).toBe('/media/abc/w1600');
  });

  it('uses the largest variant when more is requested than exists', () => {
    expect(load('/media/abc', 2000)).toBe('/media/abc/w1600');
    expect(load('/media/abc', 3840)).toBe('/media/abc/w1600');
  });

  it('works for the branded placeholder', () => {
    expect(load('/media/placeholder', 500)).toBe('/media/placeholder/w960');
  });

  it('ignores a trailing slash on the source', () => {
    expect(load('/media/abc/', 500)).toBe('/media/abc/w960');
  });

  it('refuses sources that are not media files', () => {
    expect(() => load('https://example.com/a.jpg', 500)).toThrow(/\/media\//);
    expect(() => load('/images/logo.png', 500)).toThrow(/\/media\//);
  });
});
