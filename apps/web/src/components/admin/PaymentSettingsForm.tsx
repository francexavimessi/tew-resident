'use client';

import type { PaymentInfo } from '@tew-resident/shared/schemas/payment-info';
import {
  type Settings,
  type SettingsChanges,
  settingsChangesSchema,
} from '@tew-resident/shared/schemas/settings';
import { TriangleAlert } from 'lucide-react';
import { useId } from 'react';
import { z } from 'zod';

import { PaymentDetails } from '@/components/payment/PaymentDetails';
import { TextField } from '@/components/ui/field';
import { TipBox } from '@/components/ui/TipBox';
import { lineUrl } from '@/lib/contact';

import { groupPromptpay } from './setting-fields';
import { useSettings } from './settings-state';
import { type FieldTexts, labelOf, SettingsForm, valueText } from './SettingsForm';

const { paymentAccountName, paymentBankName, paymentAccountNumber, promptpayId } =
  settingsChangesSchema.shape;
const schema = z
  .object({ paymentBankName, paymentAccountName, paymentAccountNumber, promptpayId })
  .superRefine((values, context) => {
    // Customers are told to compare the name before they transfer.
    if (!values.paymentAccountNumber) return;
    for (const [name, what] of [
      ['paymentBankName', 'ธนาคาร'],
      ['paymentAccountName', 'ชื่อบัญชี'],
    ] as const) {
      if (values[name]) continue;
      context.addIssue({ code: 'custom', path: [name], message: `กรุณากรอก${what}ของเลขบัญชีนี้` });
    }
  });

const TEXTS: FieldTexts = {
  paymentBankName: { label: 'ธนาคาร' },
  paymentAccountName: { label: 'ชื่อบัญชี' },
  paymentAccountNumber: { label: 'เลขบัญชี' },
  promptpayId: { label: 'พร้อมเพย์', show: groupPromptpay },
};

/** As the API decides it for customers: a name alone is no way to pay. */
function toPaymentInfo(settings: Settings): PaymentInfo {
  const { paymentAccountNumber: accountNumber, promptpayId: id, paymentQrUrl: qrUrl } = settings;
  if (accountNumber === null && id === null && qrUrl === null) return { configured: false };
  return {
    configured: true,
    accountName: settings.paymentAccountName,
    bankName: settings.paymentBankName,
    accountNumber,
    promptpayId: id,
    qrUrl,
  };
}

function Question({ changes, saved }: { changes: Partial<SettingsChanges>; saved: Settings }) {
  const names = Object.keys(changes);
  return (
    <>
      <p>ลูกค้าจะโอนเงินตามข้อมูลนี้ เทียบทีละตัวกับสมุดบัญชีหรือแอปธนาคารของหอพัก</p>
      <dl className="space-y-2">
        {names.map((name) => (
          <div key={name} className="rounded-xl border border-line px-3 py-2">
            <dt className="text-sm font-semibold text-ink">{labelOf(TEXTS, name)}</dt>
            <dd className="text-sm break-words text-ink-muted">
              เดิม: {valueText(TEXTS, name, saved[name as keyof Settings])}
            </dd>
            <dd className="font-heading text-xl font-semibold break-all text-ink">
              <span className="sr-only">ใหม่: </span>
              {valueText(TEXTS, name, changes[name as keyof SettingsChanges])}
            </dd>
          </div>
        ))}
      </dl>
      {saved.paymentQrUrl ? (
        <TipBox icon={TriangleAlert} title="รูป QR ยังเป็นรูปเดิม">
          <p>ถ้า QR เป็นของบัญชีเก่า ให้เปลี่ยนหรือลบรูป QR ด้านล่างด้วย</p>
        </TipBox>
      ) : null}
    </>
  );
}

/** Where customers transfer money to (AC-44). */
export function PaymentSettingsForm() {
  return (
    <SettingsForm
      name="บัญชีรับโอน"
      schema={schema}
      texts={TEXTS}
      question={(changes, saved) => <Question changes={changes} saved={saved} />}
    >
      {({ errors, saved }) => (
        <>
          <PaymentPreview />
          <TextField
            name="paymentBankName"
            label="ธนาคาร"
            autoComplete="off"
            hint="เช่น กสิกรไทย"
            defaultValue={saved.paymentBankName ?? ''}
            error={errors.paymentBankName}
          />
          <TextField
            name="paymentAccountName"
            label="ชื่อบัญชี"
            autoComplete="off"
            hint="ตรงกับชื่อที่ลูกค้าจะเห็นในแอปธนาคาร"
            defaultValue={saved.paymentAccountName ?? ''}
            error={errors.paymentAccountName}
          />
          <TextField
            name="paymentAccountNumber"
            label="เลขบัญชี"
            inputMode="numeric"
            autoComplete="off"
            hint="ใส่ขีดได้ เช่น 123-4-56789-0"
            defaultValue={saved.paymentAccountNumber ?? ''}
            error={errors.paymentAccountNumber}
          />
          <TextField
            name="promptpayId"
            label="พร้อมเพย์"
            inputMode="numeric"
            autoComplete="off"
            hint="เบอร์มือถือ เลขประจำตัว 13 หลัก หรือ e-Wallet 15 หลัก เว้นว่างได้"
            defaultValue={saved.promptpayId ?? ''}
            error={errors.promptpayId}
          />
        </>
      )}
    </SettingsForm>
  );
}

/** What is saved, in the very component that customers see. */
function PaymentPreview() {
  const { settings } = useSettings();
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-line bg-ground p-4">
      <h3 id={id} className="font-semibold text-ink">
        ที่ลูกค้าเห็นตอนนี้
      </h3>
      <p className="mb-3 text-sm text-ink-muted">
        เฉพาะลูกค้าที่จองและยืนยันอีเมลแล้ว และผู้อาศัย เห็นข้อมูลนี้ คนทั่วไปไม่เห็น
      </p>
      <PaymentDetails
        info={toPaymentInfo(settings)}
        contact={{
          phone: settings.contactPhone,
          lineId: settings.lineId,
          lineUrl: lineUrl(settings.lineId),
        }}
      />
    </section>
  );
}
