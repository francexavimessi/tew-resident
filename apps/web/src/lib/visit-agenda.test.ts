import { describe, expect, it } from 'vitest';

import { agendaDays, agendaHref, dayParam, periodLabel } from './visit-agenda';

const today = '2026-12-24';

describe('the address of the agenda', () => {
  it.each([
    ['2026-12-20', '2026-12-20'],
    [undefined, today],
    ['', today],
    ['2026-02-30', today],
    ['20/12/2569', today],
    ['0001-01-01', today],
    ['9999-12-31', today],
    ['2026-12-20T00:00:00Z', today],
    ['../blocklist', today],
    [['2026-12-20', '2026-12-21'], today],
  ])('date=%s is %s', (value, day) => expect(dayParam(value, today)).toBe(day));

  it('has nothing in it that is the usual', () => {
    expect(agendaHref({ day: today, view: 'day' }, today)).toBe('/admin/visits');
    expect(agendaHref({ day: '2026-12-20', view: 'week', status: 'REQUESTED' }, today)).toBe(
      '/admin/visits?date=2026-12-20&view=week&status=REQUESTED',
    );
  });
});

describe('the days of the agenda', () => {
  it('are one, or the week from Monday to Sunday around it', () => {
    expect(agendaDays({ day: today, view: 'day' })).toEqual([today]);
    const week = agendaDays({ day: today, view: 'week' });
    expect(week).toHaveLength(7);
    expect([week[0], week[6]]).toEqual(['2026-12-21', '2026-12-27']);
    expect(agendaDays({ day: '2026-12-21', view: 'week' })).toEqual(week);
    expect(agendaDays({ day: '2026-12-27', view: 'week' })).toEqual(week);
  });

  it('are named with the year of the Buddhist Era, both of them at the turn of it', () => {
    expect(periodLabel({ day: today, view: 'day' })).toBe('วันพฤหัสบดี 24 ธ.ค. 2569');
    expect(periodLabel({ day: today, view: 'week' })).toBe('21 ธ.ค. – 27 ธ.ค. 2569');
    expect(periodLabel({ day: '2027-01-01', view: 'week' })).toBe('28 ธ.ค. 2569 – 3 ม.ค. 2570');
  });
});
