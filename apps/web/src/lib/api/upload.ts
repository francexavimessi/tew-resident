import type { z } from 'zod';

import { networkError, readAnswer } from './answer';
import { ApiError } from './error';

/** 5 MB on a slow phone, and the server's own work on the picture after that. */
const UPLOAD_TIMEOUT_MS = 180_000;

export interface UploadOptions<Schema extends z.ZodType> {
  /** With the picture in `file`. */
  body: FormData;
  schema: Schema;
  /** How much of the request has really been sent, 0 to 1. After 1 the server is still at work. */
  onProgress?: ((sent: number) => void) | undefined;
  timeoutMs?: number;
}

/**
 * apiRequest for a file: the same answers and errors, and it tells how much was sent, which fetch
 * cannot do. NETWORK does not mean that the file was not stored: read the state again.
 */
export function uploadRequest<Schema extends z.ZodType>(
  method: 'POST' | 'PUT',
  path: `/api/${string}`,
  { body, schema, onProgress, timeoutMs = UPLOAD_TIMEOUT_MS }: UploadOptions<Schema>,
): Promise<z.output<Schema>> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, path);
    request.setRequestHeader('accept', 'application/json');
    request.timeout = timeoutMs;
    request.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      if (lengthComputable) onProgress?.(loaded / total);
    };
    request.upload.onload = () => onProgress?.(1);
    const fail = () => reject(networkError());
    request.onerror = fail;
    request.ontimeout = fail;
    request.onabort = fail;
    request.onload = () => {
      try {
        resolve(readAnswer(request.status, request.responseText, schema));
      } catch (error) {
        // The page of a proxy with a limit of its own, not the API's answer.
        const isTooLarge = error instanceof ApiError && error.status === 413;
        reject(
          isTooLarge && error.code === 'INTERNAL'
            ? new ApiError(413, 'FILE_TOO_LARGE', 'ไฟล์มีขนาดใหญ่เกินไป กรุณาย่อรูปก่อน')
            : (error as Error),
        );
      }
    };
    request.send(body);
  });
}
