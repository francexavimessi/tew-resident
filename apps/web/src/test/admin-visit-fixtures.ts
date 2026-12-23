import type { AdminVisitDetail, AdminVisitItem } from '@tew-resident/shared/schemas/visits';

import { BOOKER, makeStanding } from './admin-booking-fixtures';
import { uuid } from './admin-fixtures';

/** Viewings as the back office sees them. This one is on Friday 25 December 2026, 10:00 to 10:30. */
export const VISIT_ID = uuid(1001);

export const makeAdminVisitItem = (overrides: Partial<AdminVisitItem> = {}): AdminVisitItem => ({
  id: VISIT_ID,
  status: 'REQUESTED',
  startsAt: '2026-12-25T03:00:00.000Z',
  endsAt: '2026-12-25T03:30:00.000Z',
  contact: BOOKER,
  roomNumbers: ['301', '302'],
  createdAt: '2026-12-24T02:00:00.000Z',
  scheduleIssue: null,
  ...overrides,
});

export const makeVisitedRoom = (
  number: string,
  status: AdminVisitDetail['rooms'][number]['status'] = 'AVAILABLE',
): AdminVisitDetail['rooms'][number] => ({
  id: uuid(Number(number)),
  number,
  roomTypeName: 'แอร์',
  status,
});

export const makeAdminVisit = (overrides: Partial<AdminVisitDetail> = {}): AdminVisitDetail => ({
  ...makeAdminVisitItem(),
  hasStarted: false,
  rescheduledFrom: null,
  rooms: [makeVisitedRoom('301'), makeVisitedRoom('302')],
  note: null,
  consentAt: '2026-12-24T01:55:00.000Z',
  emailVerifiedAt: '2026-12-24T02:00:00.000Z',
  decidedBy: null,
  decidedAt: null,
  cancelReason: null,
  cancelledBy: null,
  cancelledAt: null,
  outcomeMarkedBy: null,
  outcomeMarkedAt: null,
  bookingId: null,
  standing: makeStanding(),
  bookerEmail: { type: 'VISIT_CREATED', status: 'SENT', at: '2026-12-24T02:00:05.000Z' },
  ...overrides,
});
