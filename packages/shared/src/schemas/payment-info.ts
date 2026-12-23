import { z } from 'zod';

/**
 * GET /api/my/payment-info and GET /api/booker/payment-info (AC-44): where to transfer money to.
 * `configured` is false until there is an account number, a PromptPay id or a QR picture; the page
 * then asks people to contact the dorm.
 */
export const paymentInfoSchema = z.discriminatedUnion('configured', [
  z.object({ configured: z.literal(false) }).strict(),
  z
    .object({
      configured: z.literal(true),
      accountName: z.string().nullable(),
      bankName: z.string().nullable(),
      accountNumber: z.string().nullable(),
      /** Digits only. */
      promptpayId: z.string().nullable(),
      /** A PNG at `/api/files/<id>`, for accounts and booker sessions only. */
      qrUrl: z.string().nullable(),
    })
    .strict(),
]);

export type PaymentInfo = z.output<typeof paymentInfoSchema>;
