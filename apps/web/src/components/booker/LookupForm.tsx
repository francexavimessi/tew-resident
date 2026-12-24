'use client';

import {
  bookerLookupRequestSchema,
  TURNSTILE_ACTIONS,
  verificationRequestedSchema,
} from '@tew-resident/shared/schemas/verification';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { EmailField } from '@/components/ui/field';
import { TurnstileWidget, useTurnstile } from '@/components/verification/TurnstileWidget';
import { VerifyEmailStep } from '@/components/verification/VerifyEmailStep';
import { apiRequest } from '@/lib/api/client';
import type { DormContact } from '@/lib/contact';
import { goTo } from '@/lib/navigate';
import { type PendingRequest, usePendingRequest } from '@/lib/pending-request';
import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';

export interface LookupFormProps {
  siteKey: string;
  contact: DormContact;
}

/**
 * Finds the bookings and viewings of an email (AC-48): email → code → the items. It says and does
 * the same for every email (R16); only the inbox of its owner tells whether there is something.
 */
export function LookupForm({ siteKey, contact }: LookupFormProps) {
  const [pending, setPending] = usePendingRequest('lookup');
  // The link of the email, opened in another tab of this browser, has already signed it in.
  useRefreshOnReturn(pending !== null);

  if (!pending) return <EmailForm siteKey={siteKey} contact={contact} onRequested={setPending} />;
  return (
    <VerifyEmailStep
      purpose="lookup"
      request={pending}
      onConfirmed={() => {
        setPending(null);
        return goTo('/my/bookings');
      }}
      onResent={({ verificationId, maskedEmail }) =>
        setPending({ ...pending, verificationId, maskedEmail, codeSentAt: Date.now() })
      }
      onRestart={() => setPending(null)}
      restartLabel="ใช้อีเมลอื่น"
      contact={contact}
    />
  );
}

function EmailForm({
  siteKey,
  contact,
  onRequested,
}: LookupFormProps & { onRequested: (request: PendingRequest) => void }) {
  const captcha = useTurnstile(siteKey, TURNSTILE_ACTIONS.LOOKUP);
  const form = useApiForm({
    schema: bookerLookupRequestSchema.pick({ email: true }),
    send: async ({ email }) => {
      try {
        const { verificationId, maskedEmail } = await apiRequest(
          'POST',
          '/api/public/booker-lookup',
          {
            body: { email, turnstileToken: captcha.token ?? '' },
            schema: verificationRequestedSchema,
          },
        );
        onRequested({ verificationId, maskedEmail, codeSentAt: Date.now(), subject: '' });
      } finally {
        captcha.reset();
      }
    },
  });
  return (
    <form {...form.props} className="space-y-4">
      <p className="text-ink">กรอกอีเมลที่ใช้จองห้องหรือนัดดูห้อง ถ้ามีรายการ เราจะส่งรหัส 6 หลักไปให้ที่อีเมลนั้น</p>
      <FormError error={form.error} isLogin contact={contact} />
      {form.error?.code === 'CAPTCHA_UNAVAILABLE' ? <ContactButtons {...contact} /> : null}
      <EmailField name="email" label="อีเมล" autoComplete="email" error={form.errors.email} />
      <TurnstileWidget captcha={captcha} contact={contact} />
      <SubmitButton
        form={form}
        disabled={!form.isReady || captcha.token === null}
        sendingLabel="กำลังส่ง…"
      >
        ส่งรหัสไปที่อีเมล
      </SubmitButton>
    </form>
  );
}
