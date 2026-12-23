'use client';

import {
  settingsChangesSchema,
  type TestEmailResult,
  testEmailResultSchema,
} from '@tew-resident/shared/schemas/settings';
import { CircleAlert, CircleCheck, MailWarning, Send } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { EmailField } from '@/components/ui/field';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { ApiError, toApiError } from '@/lib/api/error';
import { isUnclear } from '@/lib/api/send-once';

import { useSettings } from './settings-state';
import { type FieldTexts, SettingsForm } from './SettingsForm';

const schema = z.object({ adminNotifyEmail: settingsChangesSchema.shape.adminNotifyEmail });
const TEXTS: FieldTexts = { adminNotifyEmail: { label: 'อีเมลรับแจ้งเตือน' } };

/** Where the dorm hears of bookings and viewings, and whether email works at all (R11, R14). */
export function NotificationSettingsForm() {
  const { settings } = useSettings();
  const { isConfigured, failedLast24Hours } = settings.mail;
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      {isConfigured ? null : (
        <TipBox icon={MailWarning} title="ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์อีเมล">
          <p>ระบบจึงยังส่งอีเมลไม่ได้เลย รวมถึงรหัสยืนยันของลูกค้า ให้ผู้ดูแลเซิร์ฟเวอร์ตั้งค่า SMTP_URL</p>
        </TipBox>
      )}
      <div
        // Of the one field of this form: the test goes to the saved address.
        onInput={(event) => {
          if (event.target instanceof HTMLInputElement) setTyped(event.target.value);
        }}
      >
        <SettingsForm name="การแจ้งเตือน" schema={schema} texts={TEXTS}>
          {({ errors, saved }) => (
            <EmailField
              name="adminNotifyEmail"
              label="อีเมลรับแจ้งเตือน"
              autoComplete="off"
              hint="ระบบส่งไปที่นี่เมื่อมีการจองหรือนัดใหม่ ถ้าเว้นว่างจะเห็นเฉพาะที่กระดิ่งในหลังบ้าน"
              defaultValue={saved.adminNotifyEmail ?? ''}
              error={errors.adminNotifyEmail}
            />
          )}
        </SettingsForm>
      </div>
      <TestEmail
        to={settings.adminNotifyEmail}
        isChanged={
          typed !== null &&
          typed.trim().toLowerCase() !== (settings.adminNotifyEmail ?? '').toLowerCase()
        }
      />
      <p className="flex gap-2 text-sm text-ink">
        {failedLast24Hours > 0 ? (
          <>
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cta" />
            <span>
              <span className="font-semibold">
                ใน 24 ชั่วโมงที่ผ่านมา ส่งไม่สำเร็จ {failedLast24Hours} ฉบับ
              </span>{' '}
              ลองทดสอบส่ง ถ้าไม่ผ่านให้แจ้งผู้ดูแลเซิร์ฟเวอร์
            </span>
          </>
        ) : (
          <>
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>ใน 24 ชั่วโมงที่ผ่านมา ไม่มีอีเมลที่ส่งไม่สำเร็จ</span>
          </>
        )}
      </p>
    </div>
  );
}

const NO_ANSWER = new ApiError(
  0,
  'UNKNOWN_RESULT',
  'ระบบไม่ตอบกลับ จึงไม่แน่ใจว่าส่งแล้วหรือยัง กรุณาตรวจกล่องจดหมายก่อนลองใหม่',
);

function TestEmail({ to, isChanged }: { to: string | null; isChanged: boolean }) {
  const id = useId();
  const [isBusy, setBusy] = useState(false);
  const isRunning = useRef(false);
  const [result, setResult] = useState<TestEmailResult | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  async function send() {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      setResult(
        await apiRequest('POST', '/api/admin/settings/test-email', {
          schema: testEmailResultSchema,
        }),
      );
    } catch (failure) {
      setError(isUnclear(failure) ? NO_ANSWER : toApiError(failure));
    } finally {
      isRunning.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={id} className="space-y-2 rounded-2xl border border-line p-4">
      <h3 id={id} className="font-semibold text-ink">
        ทดสอบว่าอีเมลส่งได้จริง
      </h3>
      <p className="text-sm break-words text-ink">
        {to === null
          ? 'บันทึกอีเมลก่อน แล้วจึงทดสอบส่งได้'
          : isChanged
            ? `บันทึกอีเมลก่อน การทดสอบส่งไปที่อีเมลที่บันทึกไว้ คือ ${to}`
            : `ส่งอีเมล 1 ฉบับไปที่ ${to}`}
      </p>
      <Button
        type="button"
        variant="secondary"
        disabled={to === null || isChanged}
        aria-disabled={isBusy || undefined}
        className="aria-disabled:opacity-60"
        onClick={() => void send()}
      >
        <Send aria-hidden="true" />
        {isBusy ? 'กำลังส่ง…' : 'ทดสอบส่งอีเมล'}
      </Button>
      <FormError error={error} />
      <div role="status" className="text-sm text-ink">
        {result ? (
          <div className="flex gap-2">
            {result.sent ? (
              <CircleCheck
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-status-available-ink"
              />
            ) : (
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cta" />
            )}
            <div className="min-w-0 break-words">
              <p className="font-semibold">
                {result.sent ? `ส่งสำเร็จ ไปที่ ${result.to}` : `ส่งไม่สำเร็จ ไปที่ ${result.to}`}
              </p>
              {result.sent ? <p>ถ้าไม่เห็นในกล่องจดหมาย ให้ดูในโฟลเดอร์สแปม</p> : null}
              {result.message ? <p>{result.message}</p> : null}
              {result.detail ? (
                <p className="text-ink-muted">รายละเอียดสำหรับผู้ดูแลเซิร์ฟเวอร์: {result.detail}</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
