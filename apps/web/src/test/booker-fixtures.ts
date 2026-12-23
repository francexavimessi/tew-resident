import type { BookerBooking, BookerVisit } from '@tew-resident/shared/schemas/booker';
import type { PaymentInfo } from '@tew-resident/shared/schemas/payment-info';

import type { DormContact } from '@/lib/contact';

export const BOOKING_ID = '11111111-1111-4111-8111-111111111111';
export const VISIT_ID = '22222222-2222-4222-8222-222222222222';
export const REQUEST_ID = '7b0e0c9e-6c1f-4f0e-9a55-0d8a4c1f2b11';
/** The moment the tests take place. */
export const NOW = Date.parse('2026-12-24T03:00:00Z');

export const CONTACT: DormContact = {
  phone: '020000000',
  lineUrl: 'https://line.me/R/ti/p/%40example-dorm',
  lineId: '@example-dorm',
};

const masked = { name: 'สม*** ใจ***', email: 'so***@example.com', phone: '08x-xxx-5678' };

export function makeBooking(overrides: Partial<BookerBooking> = {}): BookerBooking {
  return {
    id: BOOKING_ID,
    contact: masked,
    createdAt: '2026-12-24T02:00:00.000Z',
    cancelledBy: null,
    reason: null,
    roomNumber: '301',
    status: 'PENDING',
    moveInDate: '2027-01-05',
    rentSatang: 450_000,
    depositSatang: 900_000,
    holdExpiresAt: '2026-12-25T02:00:00.000Z',
    depositSlipUrl: null,
    ...overrides,
  };
}

export function makeVisit(overrides: Partial<BookerVisit> = {}): BookerVisit {
  return {
    id: VISIT_ID,
    contact: masked,
    createdAt: '2026-12-24T02:00:00.000Z',
    cancelledBy: null,
    reason: null,
    status: 'REQUESTED',
    startsAt: '2026-12-26T03:00:00.000Z',
    endsAt: '2026-12-26T03:30:00.000Z',
    roomNumbers: ['301', '302'],
    ...overrides,
  };
}

export function makePayment(
  overrides: Partial<Extract<PaymentInfo, { configured: true }>> = {},
): PaymentInfo {
  return {
    configured: true,
    accountName: 'หอพักตัวอย่างฟ้าใส',
    bankName: 'ธนาคารตัวอย่าง',
    accountNumber: '123-4-56789-0',
    promptpayId: '0812345678',
    qrUrl: '/api/files/33333333-3333-4333-8333-333333333333',
    ...overrides,
  };
}
