import type { Me } from '@tew-resident/shared/schemas/auth';

/** A current resident of room 301, as GET /api/auth/me returns them. */
export function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: '7b0e0c9e-6c1f-4f0e-9a55-0d8a4c1f2b11',
    fullName: 'สมหญิง ใจดี',
    email: 'somying@example.com',
    phone: '0812345678',
    role: 'RESIDENT',
    mustChangePassword: false,
    isCurrentResident: true,
    residence: { roomNumber: '301', startDate: '2026-12-01' },
    ...overrides,
  };
}
