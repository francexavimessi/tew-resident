'use client';

import {
  VERIFICATION_CODE_MINUTES,
  VERIFICATION_LINK_HOURS,
  VERIFICATION_RESEND_SECONDS,
} from '@tew-resident/shared/booking-rules';
import {
  bookerSessionSchema,
  type Confirmation,
  confirmationSchema,
  confirmCodeRequestSchema,
  type VerificationRequested,
  verificationRequestedSchema,
} from '@tew-resident/shared/schemas/verification';
import { MailCheck } from 'lucide-react';
import { useRef, useState } from 'react';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { ApiError, isNotFound, isUnauthenticated, toApiError } from '@/lib/api/error';
import { isUnclear } from '@/lib/api/send-once';
import type { DormContact } from '@/lib/contact';
import type { PendingKind, PendingRequest } from '@/lib/pending-request';

import { CodeInput } from './CodeInput';
import { ResendButton } from './ResendButton';
import {
  type ElsewhereOutcome,
  readStatus,
  useVerificationStatus,
} from './use-verification-status';

export interface VerifyEmailStepProps {
  purpose: PendingKind;
  /** From the answer to the form, or from storage after a reload (usePendingRequest). */
  request: PendingRequest;
  /** The code was right. What it returns is waited for, so goTo keeps the form busy. */
  onConfirmed: (confirmation: Confirmation) => unknown;
  /** The link was opened somewhere else, so this browser may have no session. Never for a lookup. */
  onConfirmedElsewhere?: (outcome: ElsewhereOutcome) => void;
  /** A new code was sent; keep this in place of `request`. */
  onResent: (requested: VerificationRequested) => void;
  /** Back to the form. */
  onRestart: () => void;
  restartLabel: string;
  contact: DormContact;
}

const OF_THE_CODE = ['CODE_INVALID', 'CODE_LOCKED', 'CODE_EXPIRED'];

/** `error` with its message at the code field. */
const atCode = ({ status, code, message }: ApiError) =>
  new ApiError(status, code, message, { code: message });

/**
 * The step after a booking, viewing or lookup form: the code from the email (AC-46). Pressing the
 * link of the email instead works too, also on another device, and this page then finds out.
 */
export function VerifyEmailStep({
  purpose,
  request: { verificationId, maskedEmail, codeSentAt },
  onConfirmed,
  onConfirmedElsewhere,
  onResent,
  onRestart,
  restartLabel,
  contact,
}: VerifyEmailStepProps) {
  const path = `/api/public/verifications/${verificationId}` as const;
  const isLookup = purpose === 'lookup';
  const isConfirming = useRef(false);
  const [isGone, setGone] = useState(false);

  useVerificationStatus(isLookup || isGone ? null : verificationId, isConfirming, (outcome) =>
    onConfirmedElsewhere?.(outcome),
  );

  /** Whether the email is proven already, by the link or by a code whose answer was lost. */
  async function isConfirmedAlready(): Promise<boolean> {
    if (isLookup) {
      try {
        const session = await apiRequest('GET', '/api/booker/session', {
          schema: bookerSessionSchema,
        });
        if (session.scope !== 'EMAIL') return false;
      } catch (error) {
        if (isUnauthenticated(error)) return false;
        throw error;
      }
      await onConfirmed({ outcome: 'EMAIL_VERIFIED' });
      return true;
    }
    const answer = await readStatus(verificationId);
    if (answer.status !== 'VERIFIED') return false;
    onConfirmedElsewhere?.(answer.outcome);
    return true;
  }

  const form = useApiForm({
    schema: confirmCodeRequestSchema,
    send: async (body) => {
      isConfirming.current = true;
      try {
        await onConfirmed(
          await apiRequest('POST', `${path}/confirm`, { body, schema: confirmationSchema }),
        );
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (isNotFound(error)) {
          setGone(true);
          return;
        }
        if (error.code === 'CODE_EXPIRED' || isUnclear(error)) {
          const isDone = await isConfirmedAlready().catch(() => {
            throw new ApiError(
              0,
              'UNKNOWN_RESULT',
              'เชื่อมต่อกับระบบไม่ได้ จึงยังไม่รู้ว่ายืนยันแล้วหรือยัง กรุณาตรวจสอบอินเทอร์เน็ตแล้วกดยืนยันอีกครั้ง',
            );
          });
          if (isDone) return;
        }
        if (isUnclear(error)) {
          throw new ApiError(0, 'NETWORK', 'ระบบไม่ตอบกลับ และยังไม่ได้ยืนยัน กรุณากดยืนยันอีกครั้ง');
        }
        if (!OF_THE_CODE.includes(error.code)) throw error;
        // Six digits fill the field: the next code needs room.
        const field = form.props.ref.current?.elements.namedItem('code');
        if (field instanceof HTMLInputElement) field.value = '';
        throw atCode(error);
      } finally {
        isConfirming.current = false;
      }
    },
  });

  const [resend, setResend] = useState<{
    isBusy: boolean;
    isDone: boolean;
    error: ApiError | null;
    notBefore: number;
  }>({ isBusy: false, isDone: false, error: null, notBefore: 0 });

  async function sendNewCode() {
    setResend((state) => ({ ...state, isBusy: true, isDone: false, error: null }));
    let error: ApiError | null = null;
    try {
      onResent(await apiRequest('POST', `${path}/resend`, { schema: verificationRequestedSchema }));
    } catch (failure) {
      error = toApiError(failure);
      if (isNotFound(error)) setGone(true);
      // Confirmed meanwhile: then this step is over.
      if (error.code === 'LINK_EXPIRED' && (await isConfirmedAlready().catch(() => false))) return;
      if (isUnclear(error)) {
        error = new ApiError(
          0,
          'NETWORK',
          'ระบบไม่ตอบกลับ รหัสใหม่อาจถูกส่งแล้ว กรุณาดูอีเมลก่อน ถ้าไม่มีให้ขออีกครั้ง',
        );
      }
    }
    setResend({
      isBusy: false,
      isDone: error === null,
      error,
      notBefore: error?.retryAfter === undefined ? 0 : Date.now() + error.retryAfter * 1000,
    });
  }

  if (isGone) {
    return (
      <Notice icon={MailCheck} title="คำขอนี้หมดอายุแล้ว" isResult>
        <p>ยังไม่มีการจองหรือนัดเกิดขึ้น กรุณาส่งคำขออีกครั้งเพื่อรับรหัสใหม่</p>
        <Button type="button" onClick={onRestart}>
          เริ่มใหม่
        </Button>
      </Notice>
    );
  }

  return (
    <Notice icon={MailCheck} title="กรอกรหัสจากอีเมล" isResult>
      <p>
        {isLookup ? 'ถ้ามีรายการ เราส่งรหัสไปที่อีเมลแล้ว ' : 'เราส่งรหัสยืนยันไปที่ '}
        <span className="inline-block max-w-full font-semibold wrap-break-word">
          {maskedEmail}
        </span>{' '}
        <span className="whitespace-nowrap">รหัสใช้ได้ {VERIFICATION_CODE_MINUTES} นาที</span>
      </p>
      <form {...form.props} className="space-y-3">
        <FormError error={form.error} isLogin />
        <CodeInput error={form.errors.code} />
        <SubmitButton form={form} variant="cta" sendingLabel="กำลังยืนยัน…">
          ยืนยันอีเมล
        </SubmitButton>
      </form>

      <div className="space-y-2">
        <ResendButton
          availableAt={Math.max(codeSentAt + VERIFICATION_RESEND_SECONDS * 1000, resend.notBefore)}
          isBusy={resend.isBusy}
          onResend={() => void sendNewCode()}
        />
        <p role="status" className="text-sm font-semibold text-ink">
          {resend.isDone ? 'ส่งรหัสใหม่แล้ว ใช้รหัสในอีเมลฉบับล่าสุด รหัสเดิมใช้ไม่ได้แล้ว' : null}
        </p>
        <FormError error={resend.error} isLogin />
      </div>

      <TipBox title="ไม่เห็นอีเมล หรือเปิดหน้านี้จาก LINE?">
        <ul role="list" className="list-disc space-y-1 pl-4">
          <li>รอ 1–2 นาที แล้วดูในโฟลเดอร์สแปมหรือโปรโมชัน</li>
          <li>ออกไปเปิดแอปอีเมลได้ กลับมาหน้านี้แล้วกรอกรหัสต่อได้เลย</li>
          <li>
            หรือกดลิงก์ในอีเมลแทนการกรอกรหัส กดจากเครื่องไหนก็ได้ ลิงก์ใช้ได้ {VERIFICATION_LINK_HOURS} ชั่วโมง
          </li>
        </ul>
      </TipBox>

      <Button type="button" variant="ghost" className="-ml-5" onClick={onRestart}>
        {restartLabel}
      </Button>
      <div>
        <p className="mb-2 text-sm text-ink-muted">ยืนยันไม่ได้? ติดต่อหอพัก</p>
        <ContactButtons {...contact} />
      </div>
    </Notice>
  );
}
