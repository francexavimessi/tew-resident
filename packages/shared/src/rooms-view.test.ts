import { describe, expect, it } from 'vitest';

import { DEFAULT_ROOMS_VIEW, isRoomsView, parseRoomsView, ROOMS_VIEWS } from './rooms-view';

describe('rooms view (`/rooms?view=`)', () => {
  it('has the photo cards and the floor plan', () => {
    expect(ROOMS_VIEWS).toEqual(['photos', 'plan']);
  });

  it('opens on the photo cards until Q7 is answered (Default assumptions)', () => {
    expect(DEFAULT_ROOMS_VIEW).toBe('photos');
  });

  it.each([
    ['no value', undefined],
    ['an empty value', ''],
    ['an unknown value', 'xxx'],
    ['a value in another case', 'PLAN'],
    ['an empty list', []],
  ])('gives the default view for %s', (_, value) => {
    expect(parseRoomsView(value)).toBe('photos');
  });

  it.each(['plan', 'photos'] as const)('keeps a known view: %s', (view) => {
    expect(parseRoomsView(view)).toBe(view);
  });

  it('reads the first value when the parameter is repeated', () => {
    expect(parseRoomsView(['plan', 'photos'])).toBe('plan');
    expect(parseRoomsView(['xxx', 'plan'])).toBe('photos');
  });

  it('tells known views from anything else', () => {
    expect(isRoomsView('plan')).toBe(true);
    expect(isRoomsView('photos')).toBe(true);
    expect(isRoomsView('grid')).toBe(false);
    expect(isRoomsView(undefined)).toBe(false);
  });
});
