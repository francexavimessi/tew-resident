import { isPgError, PG_ERROR } from '../../db/errors';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';

export const invalidField = (field: string, message: string) =>
  new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, { fields: { [field]: message } });

const NUMBER_TAKEN = 'เลขห้องนี้มีอยู่แล้ว';

/** AC-18. */
export const duplicateRoomNumber = () =>
  new DomainError('DUPLICATE_ROOM_NUMBER', NUMBER_TAKEN, { fields: { number: NUMBER_TAKEN } });

/** Of many new rooms: a field for each number that is taken. */
export const duplicateRoomNumbers = (numbers: readonly string[]) =>
  new DomainError('DUPLICATE_ROOM_NUMBER', `มีเลขห้องนี้อยู่แล้ว: ${numbers.join(', ')}`, {
    fields: Object.fromEntries(numbers.map((number) => [number, NUMBER_TAKEN])),
  });

export const isNumberTaken = (error: unknown) =>
  isPgError(error, PG_ERROR.UNIQUE_VIOLATION, 'rooms_number_active_uq');

/** The error for whoever comes second with a number, of a room or a floor. */
export function toNumberError(error: unknown): unknown {
  if (isNumberTaken(error)) return duplicateRoomNumber();
  if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION, 'floors_number_active_uq')) {
    const message = 'เลขชั้นนี้มีอยู่แล้ว';
    return new DomainError('DUPLICATE_FLOOR_NUMBER', message, { fields: { number: message } });
  }
  return error;
}

/** Only a room or floor that is not archived can be changed. */
export function assertNotArchived(
  what: 'ห้อง' | 'ชั้น',
  { archivedAt }: { archivedAt: Date | null },
): void {
  if (archivedAt === null) return;
  throw new DomainError('INVALID_TRANSITION', `${what}นี้ถูกย้ายไปที่เก็บแล้ว กรุณากู้คืนก่อนแก้ไข`);
}
