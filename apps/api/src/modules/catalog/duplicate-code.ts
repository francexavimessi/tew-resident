import { isPgError, PG_ERROR } from '../../db/errors';
import { DomainError } from '../../http/errors';

/** DUPLICATE_CODE for a violation of this unique index, else undefined. */
export function duplicateCode(error: unknown, constraint: string): DomainError | undefined {
  if (!isPgError(error, PG_ERROR.UNIQUE_VIOLATION, constraint)) return undefined;
  const message = 'รหัสนี้ถูกใช้แล้ว กรุณาใช้รหัสอื่น';
  return new DomainError('DUPLICATE_CODE', message, { fields: { code: message } });
}
