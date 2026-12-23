'use client';

import { emailSchema } from '@tew-resident/shared/email';
import { phoneSchema } from '@tew-resident/shared/phone';
import { reasonSchema } from '@tew-resident/shared/schemas/booking';
import {
  type BlocklistItem,
  blocklistEntrySchema,
  blocklistPageSchema,
} from '@tew-resident/shared/schemas/contacts';
import { useState } from 'react';
import { z } from 'zod';

import { useApiForm } from '@/components/forms/use-api-form';
import { RadioField, TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { conflictOf } from '@/lib/api/move-once';
import { sendOnce } from '@/lib/api/send-once';

import { ReasonDialog, ReasonField } from './ReasonDialog';
import { StepForm } from './StepForm';

/** An email or a phone number: each is blocked by itself. */
export interface BlockTarget {
  kind: BlocklistItem['kind'];
  value: string;
}
/** One that is blocked, by the id of its entry. */
export interface Block extends BlockTarget {
  id: string;
}

export const BLOCK_KIND_TH = { EMAIL: 'อีเมล', PHONE: 'เบอร์โทร' } as const;

const WHO_READS = 'เห็นเฉพาะแอดมิน ผู้จองไม่เห็นเหตุผลนี้';

const PAGE_SIZE = 100;
/** Looks through everything that is blocked now. */
async function findActive(isWanted: (item: BlocklistItem) => boolean) {
  for (let page = 1; ; page += 1) {
    const { items, total } = await apiRequest(
      'GET',
      `/api/admin/blocklist?status=ACTIVE&pageSize=${PAGE_SIZE}&page=${page}`,
      { schema: blocklistPageSchema },
    );
    const found = items.find(isWanted);
    if (found || page * PAGE_SIZE >= total) return found;
  }
}

interface Outcome {
  /** It is done; says what. */
  onDone: (message: string) => void;
  /** It was done already, by somebody else. Read the contact again. */
  onConflict: (message: string) => void;
  onBack?: (() => void) | undefined;
}

/** Hands a conflict to `onConflict`; the form shows any other error. */
async function orConflict(run: () => Promise<void>, onConflict: Outcome['onConflict']) {
  try {
    await run();
  } catch (error) {
    const conflict = conflictOf(error);
    if (conflict === null) throw error;
    onConflict(conflict);
  }
}

const typedSchema = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('EMAIL'), value: emailSchema, reason: reasonSchema }),
    z.object({ kind: z.literal('PHONE'), value: phoneSchema, reason: reasonSchema }),
  ],
  { error: 'กรุณาเลือกอีเมลหรือเบอร์โทร' },
);

export interface BlockContactDialogProps extends Outcome {
  /** Left out: the admin types it. */
  contact?: BlockTarget | undefined;
}

/** Blocks an email or phone number, with a reason (AC-53). Goes inside an AdminDialog. */
export function BlockContactDialog({
  contact,
  onDone,
  onConflict,
  onBack,
}: BlockContactDialogProps) {
  const [kind, setKind] = useState<BlockTarget['kind'] | null>(null);
  const form = useApiForm({
    schema: contact
      ? z.object({ reason: reasonSchema }).transform(({ reason }) => ({ ...contact, reason }))
      : typedSchema,
    send: (body) =>
      orConflict(async () => {
        const entry = await sendOnce(
          () => apiRequest('POST', '/api/admin/blocklist', { body, schema: blocklistEntrySchema }),
          () =>
            findActive(
              (item) => item.kind === body.kind && item.value === body.value.toLowerCase(),
            ),
        );
        onDone(`บล็อก${BLOCK_KIND_TH[entry.kind]} ${entry.value} แล้ว`);
      }, onConflict),
  });
  return (
    <StepForm
      form={form}
      title={contact ? `บล็อก${BLOCK_KIND_TH[contact.kind]}` : 'บล็อกผู้ติดต่อ'}
      submitLabel="บล็อก"
      onBack={onBack}
    >
      <div className="space-y-2 text-ink">
        {contact ? <p className="font-semibold break-words">{contact.value}</p> : null}
        <p>จะจองห้องหรือนัดดูห้องทางเว็บไม่ได้ และเห็นเพียงข้อความให้ติดต่อหอพัก การจองและนัดที่มีอยู่แล้วไม่ถูกยกเลิก</p>
      </div>
      {contact ? null : (
        <>
          <RadioField
            name="kind"
            legend="บล็อกด้วย"
            options={[
              { value: 'EMAIL', label: BLOCK_KIND_TH.EMAIL },
              { value: 'PHONE', label: BLOCK_KIND_TH.PHONE },
            ]}
            onChange={(value) => setKind(value === 'PHONE' ? 'PHONE' : 'EMAIL')}
            error={form.errors.kind}
          />
          <TextField
            name="value"
            label={kind ? BLOCK_KIND_TH[kind] : 'อีเมลหรือเบอร์โทร'}
            inputMode={kind === 'PHONE' ? 'tel' : 'email'}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            error={form.errors.value}
          />
        </>
      )}
      <ReasonField error={form.errors.reason} hint={WHO_READS} />
    </StepForm>
  );
}

/** Lets a blocked contact book again, with a reason (AC-53). Goes inside an AdminDialog. */
export function UnblockContactDialog({
  block: { id, kind, value },
  onDone,
  onConflict,
  onBack,
}: Outcome & { block: Block }) {
  const what = BLOCK_KIND_TH[kind];
  return (
    <ReasonDialog
      title={`ปลดบล็อก${what}`}
      submitLabel="ปลดบล็อก"
      hint={WHO_READS}
      onBack={onBack}
      onSubmit={(reason) =>
        orConflict(async () => {
          await sendOnce<unknown>(
            () =>
              apiRequest('POST', `/api/admin/blocklist/${id}/unblock`, {
                body: { reason },
                schema: blocklistEntrySchema,
              }),
            async () => ((await findActive((item) => item.id === id)) ? undefined : true),
          );
          onDone(`ปลดบล็อก${what} ${value} แล้ว`);
        }, onConflict)
      }
    >
      <p className="font-semibold break-words">{value}</p>
      <p>จะจองห้องและนัดดูห้องทางเว็บได้อีกครั้ง ประวัติการบล็อกยังเก็บไว้</p>
    </ReasonDialog>
  );
}
