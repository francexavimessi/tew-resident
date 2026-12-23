import type { VisitSlot } from '@tew-resident/shared/schemas/visit-slots';

import type { VisitOptions, VisitRoom } from '@/lib/visit-options';

export const makeVisitRoom = (number: string): VisitRoom => ({
  number,
  typeName: 'แอร์',
  rentSatang: 450_000,
  floor: `ชั้น ${number.slice(0, 1)}`,
});

/** A slot of half an hour that starts at `time` in Bangkok. */
export function makeSlot(day: string, time: string, remaining = 2): VisitSlot {
  const start = Date.parse(`${day}T${time}:00+07:00`);
  return {
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 30 * 60_000).toISOString(),
    remaining,
  };
}

/** Today is Thursday 24 December 2026. Saturday is full. */
export const makeOptions = (overrides: Partial<VisitOptions> = {}): VisitOptions => ({
  today: '2026-12-24',
  rooms: ['401', '301', '302', '303', '304', '305', '306'].map(makeVisitRoom),
  slots: [
    makeSlot('2026-12-24', '15:00'),
    makeSlot('2026-12-24', '15:30', 0),
    makeSlot('2026-12-25', '10:00', 1),
    makeSlot('2026-12-26', '10:00', 0),
  ],
  ...overrides,
});
