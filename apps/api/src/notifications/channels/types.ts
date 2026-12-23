import type { outboxEvents } from '../../db/schema';

/**
 * Who a channel talks to. ADMIN: the people running the dorm. BOOKER: the contact of a booking or
 * visit. VERIFICATION: whoever must prove an email address. ACCOUNT: a user with a login.
 */
export type Audience = 'ADMIN' | 'BOOKER' | 'VERIFICATION' | 'ACCOUNT';

/** Channels that DISABLED_CHANNELS may turn off. Add a new admin channel here as well. */
export const OPTIONAL_CHANNELS = ['in-app', 'email-admin'] as const;

export type DeliveryEvent = Pick<
  typeof outboxEvents.$inferSelect,
  /** `id` grows with time: a higher id is a later event. */
  'id' | 'type' | 'entityId'
>;

export type DeliveryResult =
  | { status: 'SENT' }
  /** Nothing to send, now or later. `reason` is stored: fixed text, never personal data. */
  | { status: 'SKIPPED'; reason: string };

export interface Channel {
  /** Stored in `notification_deliveries.channel`; never rename one. */
  readonly name: string;
  readonly audience: Audience;
  /**
   * Delivers one event. Throwing means "try again later". It can be called again for an event it
   * already delivered, if the process died before that was recorded.
   */
  deliver(event: DeliveryEvent): Promise<DeliveryResult>;
}

export const SENT: DeliveryResult = { status: 'SENT' };
export const skipped = (reason: string): DeliveryResult => ({ status: 'SKIPPED', reason });

export const NO_SMTP = skipped('SMTP_URL is not set');
export const NOT_FOUND = skipped('the item no longer exists');
