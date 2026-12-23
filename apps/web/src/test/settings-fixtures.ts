import type { Settings } from '@tew-resident/shared/schemas/settings';
import type { User } from '@tew-resident/shared/schemas/users';
import type { AdminVisitSchedule } from '@tew-resident/shared/schemas/visits';

import { uuid } from './admin-fixtures';

/** GET /api/admin/settings, like the example seed without payment details. */
export const makeSettings = (overrides: Partial<Settings> = {}): Settings => ({
  dormName: 'หอพักตัวอย่างฟ้าใส',
  tagline: 'ห้องสะอาด สว่าง เดินทางสะดวก',
  description: 'หอพัก 5 ชั้น ใกล้รถไฟฟ้า',
  addressLine: '99/9 ซอยตัวอย่าง',
  subdistrict: 'ลาดยาว',
  district: 'จตุจักร',
  province: 'กรุงเทพมหานคร',
  postalCode: '10900',
  mapUrl: 'https://maps.example.com/dorm',
  geoLat: 13.816,
  geoLng: 100.56,
  contactPhone: '020000000',
  lineId: '@example-dorm',
  contactEmail: 'dorm@example.test',
  holdHours: 48,
  depositInstructions: null,
  requireDepositSlip: false,
  bookingRequestsPerDay: 3,
  waterRateSatang: 1800,
  electricRateSatang: 800,
  billIssueDay: 25,
  billDueDay: 5,
  adminNotifyEmail: 'admin@example.test',
  paymentAccountName: null,
  paymentBankName: null,
  paymentAccountNumber: null,
  promptpayId: null,
  paymentQrUrl: null,
  logo: null,
  heroImages: [],
  mail: { isConfigured: true, failedLast24Hours: 0 },
  ...overrides,
});

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
/** Every day 10:00 to 12:00, one hour each. */
export const makeSchedule = (overrides: Partial<AdminVisitSchedule> = {}): AdminVisitSchedule => ({
  visitsEnabled: true,
  slotMinutes: 60,
  capacityPerSlot: 2,
  horizonDays: 14,
  hours: EVERY_DAY.map((weekday) => ({ weekday, startTime: '10:00', endTime: '12:00' })),
  closures: [],
  affectedVisits: [],
  ...overrides,
});

export const makeUser = (overrides: Partial<User> = {}): User => ({
  id: uuid(701),
  fullName: 'สมหญิง ทดสอบ',
  email: 'somying@example.test',
  phone: '0812345678',
  role: 'RESIDENT',
  isActive: true,
  hasPassword: true,
  mustChangePassword: false,
  roomNumber: '301',
  ...overrides,
});
