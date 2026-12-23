import { ApiError } from './error';

/** 5xx answers that promise that nothing was done. */
const NOTHING_DONE = ['SERVER_BUSY', 'CAPTCHA_UNAVAILABLE'];

/** Whether the change may have been made in spite of the error: no answer, or not a clear one. */
export function isUnclear(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  const { status, code } = error;
  return !NOTHING_DONE.includes(code) && (status < 400 || status >= 500);
}

/**
 * Sends a change that must not be made twice without anybody noticing. When it is not clear whether
 * it was made, `check` reads the state again: it returns the result if the change is there, or
 * undefined if it is not. Nothing is ever sent again from here; the person decides.
 */
export async function sendOnce<Result>(
  send: () => Promise<Result>,
  check: () => Promise<Result | undefined>,
): Promise<Result> {
  try {
    return await send();
  } catch (error) {
    if (!isUnclear(error)) throw error;
    let found: Result | undefined;
    try {
      found = await check();
    } catch {
      throw new ApiError(
        0,
        'UNKNOWN_RESULT',
        'ไม่แน่ใจว่าบันทึกแล้วหรือยัง เพราะเชื่อมต่อกับระบบไม่ได้ กรุณาโหลดหน้านี้ใหม่เพื่อตรวจสอบก่อนทำซ้ำ',
      );
    }
    if (found !== undefined) return found;
    throw new ApiError(0, 'NETWORK', 'ระบบไม่ตอบกลับ และยังไม่ได้บันทึก กรุณาลองใหม่');
  }
}
