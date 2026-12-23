import type { Database, Transaction } from '../../db/client';
import { ACTIVE_BOOKING_STATUSES, manageTokens } from '../../db/schema';
import { loadDormIdentity } from '../../mail/dorm';
import type { Mailer } from '../../mail/mailer';
import { bookingApprovedMail } from '../../mail/templates/booking-approved';
import { bookingCancelledMail } from '../../mail/templates/booking-cancelled';
import { bookingExpiredMail } from '../../mail/templates/booking-expired';
import { bookingReceivedMail } from '../../mail/templates/booking-received';
import { bookingRejectedMail } from '../../mail/templates/booking-rejected';
import type { DormIdentity, MailContent } from '../../mail/templates/layout';
import { visitCancelledMail } from '../../mail/templates/visit-cancelled';
import { visitConfirmedMail } from '../../mail/templates/visit-confirmed';
import { visitReceivedMail } from '../../mail/templates/visit-received';
import { visitRescheduledMail } from '../../mail/templates/visit-rescheduled';
import { createToken } from '../../security/tokens';
import { loadBooking, loadVisit } from '../items';
import {
  type Channel,
  type DeliveryEvent,
  type DeliveryResult,
  NO_SMTP,
  NOT_FOUND,
  SENT,
  skipped,
} from './types';

type Prepared = { to: string; content: MailContent } | DeliveryResult;

/**
 * An email can wait hours for its retry. It is dropped when the item has moved on so far that the
 * text would be false, such as "approved" after a cancellation; the later event has its own email.
 */
const OUTDATED = skipped('the item has moved on');

const isIn = <T extends string>(status: T, allowed: readonly T[]) => allowed.includes(status);

/**
 * Emails to the contact of a booking or visit (AC-47). While the item is open, every email gets its
 * own new manage link; the links of earlier emails keep working until the item is finished.
 */
export function createEmailBookerChannel({
  db,
  mailer,
  siteUrl,
}: {
  db: Database;
  mailer: Mailer | null;
  siteUrl: string;
}): Channel {
  const roomsUrl = `${siteUrl}/rooms`;

  async function createManageUrl(
    tx: Transaction,
    item: { bookingId: string } | { visitId: string },
  ): Promise<string> {
    const { token, hash } = createToken();
    await tx.insert(manageTokens).values({ ...item, tokenHash: hash });
    return `${siteUrl}/my/bookings#m=${token}`;
  }

  async function prepareBooking(
    tx: Transaction,
    dorm: DormIdentity,
    type: DeliveryEvent['type'],
    id: string,
  ): Promise<Prepared> {
    const booking = await loadBooking(tx, id);
    if (!booking) return NOT_FOUND;
    const { status, contactEmail: to } = booking;
    const data = {
      roomNumber: booking.roomNumber,
      moveInDate: booking.moveInDate,
      rentSatang: booking.quotedRentSatang,
      depositSatang: booking.quotedDepositSatang,
      roomsUrl,
    };
    const manageUrl = () =>
      isIn(status, ACTIVE_BOOKING_STATUSES) ? createManageUrl(tx, { bookingId: id }) : null;

    switch (type) {
      case 'BOOKING_CREATED': {
        if (!isIn(status, ['PENDING', 'APPROVED', 'CHECKED_IN'])) return OUTDATED;
        const holdExpiresAt = status === 'PENDING' ? booking.holdExpiresAt : null;
        const content = { ...data, holdExpiresAt, manageUrl: await manageUrl() };
        return { to, content: bookingReceivedMail(dorm, content) };
      }
      case 'BOOKING_APPROVED':
        if (!isIn(status, ['APPROVED', 'CHECKED_IN'])) return OUTDATED;
        return {
          to,
          content: bookingApprovedMail(dorm, { ...data, manageUrl: await manageUrl() }),
        };
      case 'BOOKING_REJECTED':
        return {
          to,
          content: bookingRejectedMail(dorm, { ...data, reason: booking.rejectReason }),
        };
      case 'BOOKING_CANCELLED_BY_BOOKER':
      case 'BOOKING_CANCELLED_BY_ADMIN': {
        const byBooker = type === 'BOOKING_CANCELLED_BY_BOOKER';
        const reason = byBooker ? null : booking.cancelReason;
        return { to, content: bookingCancelledMail(dorm, { ...data, byBooker, reason }) };
      }
      case 'BOOKING_EXPIRED':
        return { to, content: bookingExpiredMail(dorm, data) };
      default:
        throw new Error(`no booking email for ${type}`);
    }
  }

  async function prepareVisit(
    tx: Transaction,
    dorm: DormIdentity,
    type: DeliveryEvent['type'],
    id: string,
  ): Promise<Prepared> {
    const visit = await loadVisit(tx, id);
    if (!visit) return NOT_FOUND;
    const { startsAt, roomNumbers, rescheduledFrom: previousStartsAt, contactEmail: to } = visit;
    const data = { startsAt, roomNumbers };

    if (type === 'VISIT_CANCELLED_BY_BOOKER' || type === 'VISIT_CANCELLED_BY_ADMIN') {
      const byBooker = type === 'VISIT_CANCELLED_BY_BOOKER';
      const reason = byBooker ? null : visit.cancelReason;
      return { to, content: visitCancelledMail(dorm, { ...data, byBooker, reason, roomsUrl }) };
    }

    if (!isIn(visit.status, ['REQUESTED', 'CONFIRMED'])) return OUTDATED;
    const open = { ...data, manageUrl: await createManageUrl(tx, { visitId: id }) };
    switch (type) {
      case 'VISIT_CREATED':
        return { to, content: visitReceivedMail(dorm, open) };
      case 'VISIT_CONFIRMED':
        return { to, content: visitConfirmedMail(dorm, open) };
      case 'VISIT_RESCHEDULED':
        return { to, content: visitRescheduledMail(dorm, { ...open, previousStartsAt }) };
      default:
        throw new Error(`no visit email for ${type}`);
    }
  }

  return {
    name: 'email-booker',
    audience: 'BOOKER',
    async deliver({ type, entityId }) {
      if (!mailer) return NO_SMTP;
      if (!entityId) return NOT_FOUND;
      const dorm = await loadDormIdentity(db);
      const prepare = type.startsWith('VISIT_') ? prepareVisit : prepareBooking;
      // Committed before sending, so the link works the moment the email arrives.
      const prepared = await db.transaction((tx) => prepare(tx, dorm, type, entityId));
      if ('status' in prepared) return prepared;
      await mailer.send({ to: prepared.to, ...prepared.content });
      return SENT;
    },
  };
}
