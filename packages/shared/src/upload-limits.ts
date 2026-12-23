/**
 * What a form checks before it sends a file; the API checks again, by the content (apps/api,
 * db/schema/files.ts and storage/uploads.ts). e2e/admin-photos.spec.ts holds the two together.
 */

/** 5 MiB (AC-22). */
export const MAX_UPLOAD_BYTES = 5_242_880;

/** Pictures that can be uploaded. */
export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
