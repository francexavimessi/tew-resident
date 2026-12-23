import type { PaymentInfo } from '@tew-resident/shared/schemas/payment-info';
import { eq } from 'drizzle-orm';

import type { Queryable } from '../../db/client';
import { settings } from '../../db/schema';

/** Where a private file is opened (modules/files). */
export const privateFileUrl = (fileId: string) => `/api/files/${fileId}`;

/** Where to transfer money to (AC-44), for /api/my/payment-info and /api/booker/payment-info. */
export async function getPaymentInfo(db: Queryable): Promise<PaymentInfo> {
  const [saved] = await db
    .select({
      accountName: settings.paymentAccountName,
      bankName: settings.paymentBankName,
      accountNumber: settings.paymentAccountNumber,
      promptpayId: settings.promptpayId,
      qrFileId: settings.paymentQrFileId,
    })
    .from(settings)
    .where(eq(settings.id, 1));
  if (!saved) throw new Error('the settings row (id = 1) is missing');
  const { qrFileId, ...info } = saved;
  if (info.accountNumber === null && info.promptpayId === null && qrFileId === null) {
    return { configured: false };
  }
  return { configured: true, ...info, qrUrl: qrFileId === null ? null : privateFileUrl(qrFileId) };
}
