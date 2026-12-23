import type {
  AdminBookingDetail,
  AdminBookingItem,
} from '@tew-resident/shared/schemas/admin-bookings';
import type { BlocklistItem, ContactStanding } from '@tew-resident/shared/schemas/contacts';
import type { TenancyDetail, TenancyItem } from '@tew-resident/shared/schemas/tenancies';

import { uuid } from './admin-fixtures';

/** Bookings, contacts and tenancies as the back office sees them. */

export const BOOKER = { name: 'สมหญิง ทดสอบ', email: 'somying@example.test', phone: '0812345678' };

const NO_RECORD = { bookings: 1, cancelledByBooker: 0, expired: 0, rejected: 0, noShows: 0 };

export const makeStanding = (overrides: Partial<ContactStanding> = {}): ContactStanding => ({
  history: { email: { ...NO_RECORD }, phone: { ...NO_RECORD } },
  blocks: { email: null, phone: null },
  ...overrides,
});

export const makeAdminBookingItem = (
  overrides: Partial<AdminBookingItem> = {},
): AdminBookingItem => ({
  id: uuid(501),
  roomNumber: '301',
  status: 'PENDING',
  source: 'WEB',
  moveInDate: '2027-01-05',
  contact: BOOKER,
  rentSatang: 450_000,
  depositSatang: 900_000,
  holdExpiresAt: '2026-12-25T02:00:00.000Z',
  hasDepositSlip: false,
  createdAt: '2026-12-24T02:00:00.000Z',
  ...overrides,
});

export const makeAdminBooking = (
  overrides: Partial<AdminBookingDetail> = {},
): AdminBookingDetail => ({
  ...makeAdminBookingItem(),
  roomTypeName: 'แอร์',
  depositSlip: null,
  consentAt: '2026-12-24T01:55:00.000Z',
  emailVerifiedAt: '2026-12-24T02:00:00.000Z',
  adminNote: null,
  createdBy: null,
  decidedBy: null,
  decidedAt: null,
  rejectReason: null,
  cancelReason: null,
  cancelledBy: null,
  cancelledAt: null,
  expiredAt: null,
  checkedInAt: null,
  visitId: null,
  tenancyId: null,
  standing: makeStanding(),
  bookerEmail: { type: 'BOOKING_CREATED', status: 'SENT', at: '2026-12-24T02:00:05.000Z' },
  ...overrides,
});

export const makeTenancyItem = (overrides: Partial<TenancyItem> = {}): TenancyItem => ({
  id: uuid(601),
  status: 'ACTIVE',
  roomNumber: '301',
  resident: {
    id: uuid(701),
    fullName: BOOKER.name,
    email: BOOKER.email,
    phone: BOOKER.phone,
  },
  startDate: '2026-11-01',
  endDate: null,
  monthlyRentSatang: 450_000,
  depositSatang: 900_000,
  ...overrides,
});

export const makeTenancy = (overrides: Partial<TenancyDetail> = {}): TenancyDetail => ({
  ...makeTenancyItem(),
  startWaterReading: 12,
  startElectricReading: 3456,
  bookingId: uuid(501),
  endedBy: null,
  createdAt: '2026-11-01T03:00:00.000Z',
  ...overrides,
});

export const makeBlock = (overrides: Partial<BlocklistItem> = {}): BlocklistItem => ({
  id: uuid(801),
  kind: 'EMAIL',
  value: BOOKER.email,
  reason: 'จองแล้วไม่มา',
  createdAt: '2026-12-20T03:00:00.000Z',
  createdBy: { id: uuid(901), fullName: 'แอดมินทดสอบ' },
  removedAt: null,
  removedBy: null,
  removeReason: null,
  ...overrides,
});

/** One page of a list. */
export const makePage = <Item>(items: Item[], total = items.length) => ({
  items,
  page: 1,
  pageSize: 20,
  total,
});
