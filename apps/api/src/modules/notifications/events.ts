import type { Audience, Channel } from '../../notifications/channels/types';

/**
 * What each event is about and who hears of it. A channel serves one audience (channels/types.ts),
 * so a new admin channel gets every admin event without a change here.
 */
export const EVENTS = {
  // To the admins, and to the booker as a receipt
  BOOKING_CREATED: { entity: 'booking', audiences: ['ADMIN', 'BOOKER'] },
  BOOKING_CANCELLED_BY_BOOKER: { entity: 'booking', audiences: ['ADMIN', 'BOOKER'] },
  VISIT_CREATED: { entity: 'visit', audiences: ['ADMIN', 'BOOKER'] },
  VISIT_CANCELLED_BY_BOOKER: { entity: 'visit', audiences: ['ADMIN', 'BOOKER'] },
  // To the admins
  DEPOSIT_SLIP_UPLOADED: { entity: 'booking', audiences: ['ADMIN'] },
  MAIL_CAP_REACHED: { entity: 'settings', audiences: ['ADMIN'] },
  BILL_SLIP_UPLOADED: { entity: 'bill', audiences: ['ADMIN'] },
  MAINTENANCE_CREATED: { entity: 'maintenance_request', audiences: ['ADMIN'] },
  // To the booker
  BOOKING_APPROVED: { entity: 'booking', audiences: ['BOOKER'] },
  BOOKING_REJECTED: { entity: 'booking', audiences: ['BOOKER'] },
  BOOKING_CANCELLED_BY_ADMIN: { entity: 'booking', audiences: ['BOOKER'] },
  BOOKING_EXPIRED: { entity: 'booking', audiences: ['BOOKER'] },
  VISIT_CONFIRMED: { entity: 'visit', audiences: ['BOOKER'] },
  VISIT_RESCHEDULED: { entity: 'visit', audiences: ['BOOKER'] },
  VISIT_CANCELLED_BY_ADMIN: { entity: 'visit', audiences: ['BOOKER'] },
  // Codes and links
  EMAIL_VERIFICATION_REQUESTED: { entity: 'email_verification', audiences: ['VERIFICATION'] },
  PASSWORD_RESET_REQUESTED: { entity: 'user', audiences: ['ACCOUNT'] },
  RESIDENT_ACCOUNT_READY: { entity: 'user', audiences: ['ACCOUNT'] },
} as const satisfies Record<
  Parameters<Channel['deliver']>[0]['type'],
  { entity: string; audiences: readonly Audience[] }
>;

export type EventType = keyof typeof EVENTS;

export function channelsFor(type: EventType, channels: readonly Channel[]): Channel[] {
  const audiences: readonly Audience[] = EVENTS[type].audiences;
  return channels.filter(({ audience }) => audiences.includes(audience));
}
