import { describe, expect, it } from 'vitest';

import { choiceParam, listHref, pageParam } from './admin-list';

describe('the address of a list', () => {
  it.each([
    ['3', 3],
    [undefined, 1],
    ['0', 1],
    ['-1', 1],
    ['1.5', 1],
    ['99999', 1],
    [['2', '3'], 1],
  ])('page=%s is page %s', (value, page) => expect(pageParam(value)).toBe(page));

  it('takes only a choice that exists', () => {
    expect(choiceParam('PENDING', ['PENDING', 'APPROVED'])).toBe('PENDING');
    expect(choiceParam('pending', ['PENDING', 'APPROVED'])).toBeUndefined();
    expect(choiceParam(['PENDING'], ['PENDING'])).toBeUndefined();
    expect(choiceParam(undefined, ['PENDING'])).toBeUndefined();
  });

  it('has nothing in it that is the usual', () => {
    expect(listHref('/admin/bookings', {})).toBe('/admin/bookings');
    expect(listHref('/admin/bookings', { page: 1 })).toBe('/admin/bookings');
    expect(listHref('/admin/bookings', { status: 'PENDING', page: 2 })).toBe(
      '/admin/bookings?status=PENDING&page=2',
    );
  });
});
