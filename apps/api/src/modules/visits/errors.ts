import type { visits } from '../../db/schema';
import { DomainError } from '../../http/errors';

export type VisitStatus = (typeof visits.$inferSelect)['status'];

export const activeVisitExists = () =>
  new DomainError('ACTIVE_VISIT_EXISTS', 'อีเมลนี้มีนัดดูห้องที่ยังไม่ถึงอยู่แล้ว 1 นัด');

const SLOT_MESSAGES = {
  FULL: 'รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น',
  NOT_OFFERED: 'รอบนี้ไม่เปิดให้นัดแล้ว กรุณาเลือกรอบอื่น',
  VISITS_OFF: 'ขณะนี้หอพักไม่เปิดรับนัดดูห้อง กรุณาติดต่อหอพัก',
} as const;

/**
 * SLOT_FULL for every reason a slot cannot be had, since the answer to each is another slot. The
 * message tells them apart.
 */
export const slotUnavailable = (why: keyof typeof SLOT_MESSAGES) =>
  new DomainError('SLOT_FULL', SLOT_MESSAGES[why], {
    fields: { slotStartsAt: SLOT_MESSAGES[why] },
  });

/** `numbers` are those that cannot be visited; without any, all of them are gone. */
export function roomsNotAvailable(numbers: readonly string[] = []) {
  const message =
    numbers.length === 0
      ? 'ห้องที่เลือกไม่เปิดให้ดูแล้ว กรุณาเลือกห้องอื่น'
      : `ห้อง ${numbers.join(', ')} ไม่ว่างแล้ว กรุณาเลือกห้องอื่น`;
  return new DomainError('ROOM_NOT_AVAILABLE', message, { fields: { roomNumbers: message } });
}

const IS_NOW: Record<VisitStatus, string> = {
  REQUESTED: 'ยังรอยืนยัน',
  CONFIRMED: 'ยืนยันไปแล้ว',
  ATTENDED: 'บันทึกว่ามาแล้ว',
  NO_SHOW: 'บันทึกว่าไม่มา',
  CANCELLED: 'ถูกยกเลิกไปแล้ว',
};

export const wrongStatus = (status: VisitStatus) =>
  new DomainError('INVALID_TRANSITION', `นัดนี้${IS_NOW[status]} จึงทำรายการนี้ไม่ได้`);

export const wrongTime = (message: string) => new DomainError('INVALID_TRANSITION', message);
