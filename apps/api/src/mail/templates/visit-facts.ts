import { formatThaiDateTime } from '@tew-resident/shared/dates';

import type { MailBlock } from './layout';

export interface VisitMailData {
  startsAt: Date;
  roomNumbers: readonly string[];
}

export function visitFacts(
  visit: VisitMailData,
  extra: readonly (readonly [string, string])[] = [],
): MailBlock {
  return {
    kind: 'facts',
    rows: [
      ['วันและเวลา', formatThaiDateTime(visit.startsAt)],
      ...(visit.roomNumbers.length > 0 ? [['ห้องที่จะดู', visit.roomNumbers.join(', ')] as const] : []),
      ...extra,
    ],
  };
}

export const MANAGE_VISIT = 'จัดการนัด';
/** A viewing does not hold a room (spec 3.1). */
export const VISIT_HOLDS_NOTHING = 'การนัดดูห้องยังไม่กันห้องไว้ ถ้าอยากล็อกห้อง ให้กดจอง';
