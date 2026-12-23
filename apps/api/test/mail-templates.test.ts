import { describe, expect, it } from 'vitest';

import type { DormIdentity, MailContent } from '../src/mail/templates/layout';
import { adminNotificationMail } from '../src/mail/templates/admin-notification';
import { bookingApprovedMail } from '../src/mail/templates/booking-approved';
import { bookingCancelledMail } from '../src/mail/templates/booking-cancelled';
import { bookingExpiredMail } from '../src/mail/templates/booking-expired';
import { bookingReceivedMail } from '../src/mail/templates/booking-received';
import { bookingRejectedMail } from '../src/mail/templates/booking-rejected';
import { resetPasswordMail } from '../src/mail/templates/reset-password';
import { setPasswordMail } from '../src/mail/templates/set-password';
import { verificationMail } from '../src/mail/templates/verification';
import { visitCancelledMail } from '../src/mail/templates/visit-cancelled';
import { visitConfirmedMail } from '../src/mail/templates/visit-confirmed';
import { visitReceivedMail } from '../src/mail/templates/visit-received';
import { visitRescheduledMail } from '../src/mail/templates/visit-rescheduled';

const DORM: DormIdentity = {
  name: 'หอทดสอบ',
  phone: '021234567',
  lineId: '@testdorm',
  email: 'hello@dorm.example.test',
};
const SITE = 'https://dorm.example.test';
const manageUrl = `${SITE}/my/bookings#m=manage-token`;
const roomsUrl = `${SITE}/rooms`;
const booking = {
  roomNumber: '301',
  moveInDate: '2027-01-15',
  rentSatang: 450_000,
  depositSatang: 900_000,
};
const visit = { startsAt: new Date('2026-12-20T03:00:00Z'), roomNumbers: ['301', '302'] };
const previousStartsAt = new Date('2026-12-19T06:30:00Z');
const holdExpiresAt = new Date('2026-12-25T03:00:00Z');
const EVIL = '<img src=x onerror="alert(1)">&\'';

/** Every template, with `text` in each place that people fill in. */
function renderAll(dorm: DormIdentity, text: string): Record<string, MailContent> {
  const b = { ...booking, roomNumber: text };
  const v = { ...visit, roomNumbers: [text] };
  return {
    verification: verificationMail(dorm, {
      code: '012345',
      purpose: 'BOOKING',
      verifyUrl: `${SITE}/verify#token=verify-token`,
    }),
    bookingReceived: bookingReceivedMail(dorm, { ...b, holdExpiresAt, manageUrl }),
    bookingApproved: bookingApprovedMail(dorm, { ...b, manageUrl }),
    bookingRejected: bookingRejectedMail(dorm, { ...b, reason: text, roomsUrl }),
    bookingCancelled: bookingCancelledMail(dorm, {
      ...b,
      byBooker: false,
      reason: text,
      roomsUrl,
    }),
    bookingExpired: bookingExpiredMail(dorm, { ...b, roomsUrl }),
    visitReceived: visitReceivedMail(dorm, { ...v, manageUrl }),
    visitConfirmed: visitConfirmedMail(dorm, { ...v, manageUrl }),
    visitRescheduled: visitRescheduledMail(dorm, { ...v, previousStartsAt, manageUrl }),
    visitCancelled: visitCancelledMail(dorm, { ...v, byBooker: false, reason: text, roomsUrl }),
    setPassword: setPasswordMail(dorm, { url: `${SITE}/set-password#token=set-token` }),
    resetPassword: resetPasswordMail(dorm, { url: `${SITE}/reset-password#token=reset-token` }),
    adminNotification: adminNotificationMail(dorm, {
      title: `มีการจองใหม่ ห้อง ${text}`,
      facts: [['ห้อง', text]],
      url: `${SITE}/admin/bookings?id=1`,
    }),
  };
}

const plain = renderAll(DORM, '301');
const hostile = renderAll({ ...DORM, name: EVIL, lineId: EVIL }, EVIL);

describe('email templates', () => {
  it.each(Object.entries(plain))('%s: Thai text and HTML with the dorm', (_name, mail) => {
    expect(mail.subject).toMatch(/ – หอทดสอบ$/);
    for (const part of [mail.text, mail.html]) {
      expect(part).toContain('หอทดสอบ');
      expect(part).toMatch(/[\u0e00-\u0e7f]/);
      expect(part).not.toMatch(/undefined|null|NaN|\[object/);
    }
    // Nothing is loaded from elsewhere.
    expect(mail.html).not.toMatch(/<(img|link|script|iframe|style)\b|url\(|src=/i);
  });

  it.each(Object.entries(plain).filter(([name]) => name !== 'adminNotification'))(
    '%s: contact channels and what to do about an unexpected email',
    (_name, mail) => {
      expect(mail.text).toContain('021234567');
      expect(mail.text).toContain('@testdorm');
      expect(mail.text).toContain('ถ้าคุณไม่ได้ทำรายการนี้');
    },
  );

  it.each(Object.entries(plain))('%s: a token is only ever in the fragment', (_name, mail) => {
    for (const part of [mail.text, mail.html]) {
      for (const [url] of part.matchAll(/https:\/\/[^\s"<]+/g)) {
        const [beforeFragment = '', fragment] = url.split('#');
        expect(beforeFragment).not.toContain('token');
        if (part.includes('-token')) expect(fragment ?? '').toMatch(/^(m|token)=[a-z-]+-token$/);
      }
    }
  });

  it.each(Object.entries(hostile))('%s: escapes what people typed', (_name, mail) => {
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;');
  });

  it('puts the code in the subject and says how long it lasts', () => {
    expect(plain.verification?.subject).toBe('รหัสยืนยัน 012345 – หอทดสอบ');
    expect(plain.verification?.text).toContain('012345');
    expect(plain.verification?.text).toContain('15 นาที');
    expect(plain.verification?.text).toContain('24 ชั่วโมง');
  });

  it('shows dates in Thai and prices in baht', () => {
    expect(plain.bookingReceived?.text).toContain('15 ม.ค. 2570');
    expect(plain.bookingReceived?.text).toContain('4,500 บาท');
    expect(plain.bookingReceived?.text).toContain('25 ธ.ค. 2569 10:00 น.');
    expect(plain.visitRescheduled?.text).toContain('20 ธ.ค. 2569 10:00 น.');
    expect(plain.visitRescheduled?.text).toContain('19 ธ.ค. 2569 13:30 น.');
    expect(visitReceivedMail(DORM, { ...visit, manageUrl }).text).toContain('301, 302');
  });

  it('works before the dorm profile is filled in', () => {
    const { subject, text } = verificationMail(
      { name: '', phone: null, lineId: null, email: null },
      { code: '012345', purpose: 'LOOKUP', verifyUrl: `${SITE}/verify#token=a` },
    );
    expect(subject).toBe('รหัสยืนยัน 012345 – หอพัก');
    expect(text).not.toMatch(/null|undefined/);
  });
});
