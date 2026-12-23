'use client';

import { type Me, meSchema, profileUpdateSchema } from '@tew-resident/shared/schemas/auth';
import { CircleCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';

/** Name and phone of the signed-in person. Only an admin changes the email (G30). */
export function ProfileForm({ fullName, phone }: Pick<Me, 'fullName' | 'phone'>) {
  const router = useRouter();
  const [isSaved, setSaved] = useState(false);
  const form = useApiForm({
    schema: profileUpdateSchema,
    send: async (body) => {
      setSaved(false);
      await apiRequest('PATCH', '/api/me/profile', { body, schema: meSchema });
      setSaved(true);
      // The name in the menu comes from the server.
      router.refresh();
    },
  });
  const hasErrors = form.error !== null || Object.keys(form.errors).length > 0;

  return (
    <form {...form.props} className="space-y-4">
      <FormError error={form.error} />
      <TextField
        name="fullName"
        label="ชื่อ-นามสกุล"
        autoComplete="name"
        defaultValue={fullName}
        error={form.errors.fullName}
      />
      <TextField
        name="phone"
        label="เบอร์มือถือ"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        defaultValue={phone ?? ''}
        hint="เว้นว่างได้"
        error={form.errors.phone}
      />
      <SubmitButton form={form} sendingLabel="กำลังบันทึก…" className="sm:w-auto">
        บันทึก
      </SubmitButton>
      <div role="status">
        {isSaved && !hasErrors && !form.isSending ? (
          <p className="flex items-center gap-1.5 text-sm font-semibold text-status-available-ink">
            <CircleCheck aria-hidden="true" className="size-4" />
            บันทึกแล้ว
          </p>
        ) : null}
      </div>
    </form>
  );
}
