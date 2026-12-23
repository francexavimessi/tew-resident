import { describe, expect, it } from 'vitest';

import {
  emptyFloorText,
  isFiltered,
  readRoomsSearch,
  roomsApiQuery,
  roomsHref,
  selectedFloor,
} from './rooms-search';

describe('readRoomsSearch', () => {
  it('opens the default view with no filters for a bare /rooms', () => {
    expect(readRoomsSearch({})).toEqual({ view: 'photos', requestedView: null, filters: {} });
  });

  it('reads the view and every filter of the URL', () => {
    expect(
      readRoomsSearch({
        view: 'plan',
        floor: '3',
        type: 'air',
        min: '3000',
        max: '5000',
        available: '1',
      }),
    ).toEqual({
      view: 'plan',
      requestedView: 'plan',
      filters: { floor: '3', type: 'air', min: '3000', max: '5000', available: '1' },
    });
  });

  it('treats an unknown view as no view, so links do not carry it on', () => {
    expect(readRoomsSearch({ view: 'xxx' })).toMatchObject({ view: 'photos', requestedView: null });
  });

  it('drops empty values (a GET form sends `min=&max=`) and other parameters', () => {
    expect(readRoomsSearch({ min: '', max: '', type: 'fan', utm_source: 'line' }).filters).toEqual({
      type: 'fan',
    });
  });

  it('keeps the first value of a repeated parameter', () => {
    expect(readRoomsSearch({ type: ['air', 'fan'] }).filters).toEqual({ type: 'air' });
  });

  it('passes values it cannot judge on to the API, which answers in Thai', () => {
    expect(readRoomsSearch({ min: 'abc', available: '2' }).filters).toEqual({
      min: 'abc',
      available: '2',
    });
  });
});

describe('roomsHref', () => {
  it('is /rooms with no query when nothing is set', () => {
    expect(roomsHref({})).toBe('/rooms');
    expect(roomsHref({}, null)).toBe('/rooms');
  });

  it('writes the view first, then the filters in a fixed order', () => {
    expect(
      roomsHref({ available: '1', max: '5000', min: '3000', type: 'air', floor: '3' }, 'plan'),
    ).toBe('/rooms?view=plan&floor=3&type=air&min=3000&max=5000&available=1');
  });

  it('leaves out empty values', () => {
    expect(roomsHref({ type: '', min: '3000' })).toBe('/rooms?min=3000');
  });

  it('encodes values', () => {
    expect(roomsHref({ type: 'a b&c' })).toBe('/rooms?type=a+b%26c');
  });
});

describe('roomsApiQuery', () => {
  it('is the filters as GET /api/public/rooms takes them, without the view', () => {
    expect(roomsApiQuery({ floor: '3', type: 'air', available: '1' })).toBe(
      'floor=3&type=air&available=1',
    );
    expect(roomsApiQuery({})).toBe('');
  });
});

describe('selectedFloor', () => {
  it('is the floor filter as a number, or null', () => {
    expect(selectedFloor({ floor: '3' })).toBe(3);
    expect(selectedFloor({ floor: '-1' })).toBe(-1);
    expect(selectedFloor({})).toBeNull();
    expect(selectedFloor({ floor: 'abc' })).toBeNull();
  });
});

describe('isFiltered and emptyFloorText', () => {
  it('counts type, price and "available only" as filters, not the floor', () => {
    expect(isFiltered({ floor: '3' })).toBe(false);
    expect(isFiltered({ available: '1' })).toBe(true);
    expect(isFiltered({ min: '3000' })).toBe(true);
  });

  it('says a floor has no rooms left when only "available only" is on', () => {
    expect(emptyFloorText({ available: '1' })).toBe('ยังไม่มีห้องว่างในชั้นนี้');
  });

  it('blames the filters when type or price is set', () => {
    expect(emptyFloorText({ type: 'air' })).toBe('ไม่มีห้องที่ตรงกับตัวกรองในชั้นนี้');
    expect(emptyFloorText({ max: '3000', available: '1' })).toBe('ไม่มีห้องที่ตรงกับตัวกรองในชั้นนี้');
  });

  it('says the floor has no rooms yet when nothing is filtered', () => {
    expect(emptyFloorText({})).toBe('ยังไม่มีห้องในชั้นนี้');
  });
});
