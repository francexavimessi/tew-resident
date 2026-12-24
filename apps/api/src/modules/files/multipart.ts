import type { FastifyMultipartOptions } from '@fastify/multipart';
import type { FastifyRequest } from 'fastify';

import { MAX_UPLOAD_BYTES } from '../../db/schema/files';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';
import { UPLOAD_MESSAGES } from '../../storage/uploads';

/**
 * Multipart uploads (plan A4: `multipart/form-data`, field `file`, at most 5,242,880 bytes, one
 * file per request; Caddy also caps the body at 6 MB). buildApp registers @fastify/multipart with
 * these options; routes that take an upload call `readUpload(request)` and pass the bytes to the
 * files service. Routes that are not for admins do so inside `UploadSlots`. The client's file name
 * and declared type are read by nobody and never logged.
 */

export const UPLOAD_FIELD = 'file';

export const MULTIPART_OPTIONS = {
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 20,
    fieldSize: 10_000,
    parts: 21,
    headerPairs: 100,
  },
  throwFileSizeLimit: true,
} as const satisfies FastifyMultipartOptions;

export interface Upload {
  /** Bytes of the `file` part, or null when there was none (the route decides if it is required). */
  file: Buffer | null;
  /** Text fields by name. */
  fields: Record<string, string>;
}

/** The bytes of an upload that must have a file. Throws 400 VALIDATION for `file`. */
export function requireFile({ file }: Upload): Buffer {
  if (file === null) throw validation(UPLOAD_MESSAGES.empty);
  return file;
}

const ONE_FILE = 'ส่งไฟล์ได้ครั้งละ 1 ไฟล์ ในช่อง file';

function validation(message: string = GENERIC_MESSAGES.VALIDATION): DomainError {
  return new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
    fields: { [UPLOAD_FIELD]: message },
  });
}

/**
 * @fastify/multipart errors (by their code) as DomainErrors with Thai messages. The last two mean
 * that the client went away or took too long: nobody reads the answer, and it is no fault to log.
 */
function toDomainError(error: unknown): unknown {
  if (error instanceof DomainError || typeof error !== 'object' || error === null) return error;
  const code = (error as { code?: unknown }).code;
  switch (code) {
    case 'FST_REQ_FILE_TOO_LARGE':
      return new DomainError('FILE_TOO_LARGE', UPLOAD_MESSAGES.tooLarge, {
        fields: { [UPLOAD_FIELD]: UPLOAD_MESSAGES.tooLarge },
        cause: error,
      });
    case 'FST_FILES_LIMIT':
      return validation(ONE_FILE);
    case 'FST_FIELDS_LIMIT':
    case 'FST_PARTS_LIMIT':
    case 'FST_PROTO_VIOLATION':
    case 'FST_MP_PREMATURE_CLOSE':
    case 'ECONNRESET':
      return new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, { cause: error });
    case 'FST_INVALID_MULTIPART_CONTENT_TYPE':
      return new DomainError('UNSUPPORTED_FILE_TYPE', GENERIC_MESSAGES.UNSUPPORTED_FILE_TYPE);
    default:
      return error;
  }
}

/**
 * Reads one multipart request: the `file` part into memory (at most MAX_UPLOAD_BYTES) and the text
 * fields. Throws DomainError: 413 FILE_TOO_LARGE, 400 VALIDATION (a second file, a file in another
 * field, a field that is too long) or 415 UNSUPPORTED_FILE_TYPE (not multipart).
 */
export async function readUpload(request: FastifyRequest): Promise<Upload> {
  if (!request.isMultipart()) {
    throw new DomainError('UNSUPPORTED_FILE_TYPE', GENERIC_MESSAGES.UNSUPPORTED_FILE_TYPE);
  }

  let file: Buffer | null = null;
  const fields = new Map<string, string>();
  try {
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== UPLOAD_FIELD || file !== null) {
          part.file.resume();
          throw validation(ONE_FILE);
        }
        file = await part.toBuffer();
      } else {
        if (part.valueTruncated || typeof part.value !== 'string') throw validation();
        fields.set(part.fieldname, part.value);
      }
    }
  } catch (error) {
    throw toDomainError(error);
  }

  return { file, fields: Object.fromEntries(fields) };
}
