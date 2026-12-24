import { ApiError, isNotFound } from '@/lib/api/error';

/**
 * Saves a change of an item that another admin may have deleted since its form was opened: "not
 * found" alone says neither what is gone nor what to do. `onGone`: what the page shows is old.
 */
export async function orGone<Result>(
  noun: string,
  save: () => Promise<Result>,
  onGone?: () => void,
): Promise<Result> {
  try {
    return await save();
  } catch (error) {
    if (!isNotFound(error)) throw error;
    onGone?.();
    throw new ApiError(
      404,
      'NOT_FOUND',
      `${noun}นี้ถูกลบไปแล้ว จึงไม่ได้บันทึก ปิดหน้าต่างนี้แล้วเพิ่มใหม่ถ้ายังต้องการ`,
    );
  }
}
