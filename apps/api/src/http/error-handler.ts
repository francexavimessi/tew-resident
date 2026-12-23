import type { FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { DomainError, type ErrorBody, type FieldErrors, GENERIC_MESSAGES } from './errors';

interface ErrorResponse {
  status: number;
  body: ErrorBody;
}

const ROOT_FIELD = 'root';

function fieldName(segments: readonly PropertyKey[]): string {
  return segments.length === 0 ? ROOT_FIELD : segments.map(String).join('.');
}

/** First message per field, so the UI can show one message under each input. */
function collectFields(issues: Iterable<{ field: string; message: string }>): FieldErrors {
  const fields: FieldErrors = {};
  for (const { field, message } of issues) fields[field] ??= message;
  return fields;
}

const NOT_FOUND_BODY: ErrorBody = {
  error: { code: 'NOT_FOUND', message: GENERIC_MESSAGES.NOT_FOUND },
};
const NOT_FOUND_RESPONSE: ErrorResponse = { status: 404, body: NOT_FOUND_BODY };

function validationResponse(fields: FieldErrors): ErrorResponse {
  return {
    status: 400,
    body: { error: { code: 'VALIDATION', message: GENERIC_MESSAGES.VALIDATION, fields } },
  };
}

function statusCodeOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return undefined;
  const { statusCode } = error;
  return typeof statusCode === 'number' ? statusCode : undefined;
}

/**
 * Maps any thrown value to a status and a safe body. Only DomainError messages reach the client;
 * everything else gets a fixed Thai message, so no stack, SQL or library text leaks out.
 */
export function toErrorResponse(error: unknown): ErrorResponse {
  if (error instanceof DomainError) {
    const { code, message, fields, retryAfter } = error;
    return {
      status: error.status,
      body: {
        error: {
          code,
          message,
          ...(fields === undefined ? {} : { fields }),
          ...(retryAfter === undefined ? {} : { retryAfter }),
        },
      },
    };
  }

  // Request failed a route schema (body, querystring, params or headers).
  if (hasZodFastifySchemaValidationErrors(error)) {
    // A path with a malformed id names nothing, like one with an unknown id.
    if (error.validationContext === 'params') return NOT_FOUND_RESPONSE;
    return validationResponse(
      collectFields(
        error.validation.map((issue) => ({
          field: fieldName(issue.instancePath.split('/').filter(Boolean)),
          message: issue.message ?? GENERIC_MESSAGES.VALIDATION,
        })),
      ),
    );
  }

  // A handler or service parsed client input with zod and it failed.
  if (error instanceof z.core.$ZodError) {
    return validationResponse(
      collectFields(
        error.issues.map((issue) => ({ field: fieldName(issue.path), message: issue.message })),
      ),
    );
  }

  // Fastify and plugin errors for bad requests: malformed JSON, body too large, wrong content type.
  const statusCode = statusCodeOf(error);
  if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
    if (statusCode === 404) return NOT_FOUND_RESPONSE;
    if (statusCode === 413) {
      return {
        status: 413,
        body: { error: { code: 'FILE_TOO_LARGE', message: GENERIC_MESSAGES.FILE_TOO_LARGE } },
      };
    }
    if (statusCode === 415) {
      return {
        status: 415,
        body: {
          error: { code: 'UNSUPPORTED_FILE_TYPE', message: GENERIC_MESSAGES.UNSUPPORTED_FILE_TYPE },
        },
      };
    }
    return {
      status: 400,
      body: { error: { code: 'VALIDATION', message: GENERIC_MESSAGES.VALIDATION } },
    };
  }

  return { status: 500, body: { error: { code: 'INTERNAL', message: GENERIC_MESSAGES.INTERNAL } } };
}

export function errorHandler(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  const { status, body } = toErrorResponse(error);

  if (status >= 500 && !(error instanceof DomainError)) {
    // The stack is logged here and nowhere else.
    request.log.error({ err: error }, 'request failed');
  } else if (status >= 500) {
    request.log.warn({ err: error }, 'request failed');
  } else {
    // Client errors: log the code only. Validation detail can echo what the client sent.
    request.log.info({ errorCode: body.error.code, statusCode: status }, 'request rejected');
  }

  if (body.error.retryAfter !== undefined) {
    reply.header('retry-after', String(body.error.retryAfter));
  }
  return reply.code(status).send(body);
}

export function notFoundHandler(_request: FastifyRequest, reply: FastifyReply) {
  return reply.code(404).send(NOT_FOUND_BODY);
}
