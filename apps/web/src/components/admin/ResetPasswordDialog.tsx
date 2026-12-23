'use client';

import { temporaryPasswordSchema, type User } from '@tew-resident/shared/schemas/users';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

import { CopyButton } from '@/components/payment/CopyButton';
import { Button } from '@/components/ui/button';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { isUnclear } from '@/lib/api/send-once';
import { useLeaveWarning } from '@/lib/use-leave-warning';

import { AdminDialogTitle, useCloseGuard } from './AdminDialog';
import { ConfirmAction } from './ItemDialogParts';

export interface ResetPasswordDialogProps {
  user: User;
  /** The password was seen. */
  onDone: () => void;
  onBack: () => void;
  /** The account has changed, or may have. */
  onReset: () => void;
}

/**
 * Gives an account a temporary password (AC-33). One step of an AdminDialog. The password is in the
 * state of this component and nowhere else: it goes when the dialog closes, when the page is left,
 * and before the browser keeps the page for Back.
 */
export function ResetPasswordDialog({ user, onDone, onBack, onReset }: ResetPasswordDialogProps) {
  const [password, setPassword] = useState<string | null>(null);
  const isShown = password !== null;
  useCloseGuard(isShown ? 'ถ้าปิดตอนนี้ จะไม่เห็นรหัสผ่านนี้อีก ส่งให้เจ้าของบัญชีแล้วหรือยัง' : null);
  useLeaveWarning(isShown);
  useEffect(() => {
    if (!isShown) return;
    const forget = () => flushSync(() => setPassword(null));
    window.addEventListener('pagehide', forget);
    return () => window.removeEventListener('pagehide', forget);
  }, [isShown]);

  if (password !== null) {
    return (
      <div className="space-y-4">
        <AdminDialogTitle>รหัสผ่านชั่วคราว</AdminDialogTitle>
        <p className="break-words text-ink">
          ส่งรหัสนี้ให้ {user.fullName} ใช้เข้าสู่ระบบกับอีเมล {user.email} ระบบจะให้ตั้งรหัสผ่านใหม่ทันทีที่เข้า
        </p>
        <div className="space-y-2 rounded-2xl border-2 border-primary bg-primary-tint p-4">
          <p
            translate="no"
            className="font-mono text-2xl font-semibold break-all text-ink select-all"
          >
            {password}
          </p>
          <CopyButton value={password} what="รหัสผ่านชั่วคราว" where="รหัสผ่าน" />
        </div>
        <TipBox title="แสดงครั้งเดียว">
          <p>ปิดหน้าต่างนี้แล้วจะดูอีกไม่ได้ ถ้าลืมหรือส่งไม่ทัน ให้รีเซ็ตใหม่อีกครั้ง</p>
        </TipBox>
        <Button type="button" className="w-full" onClick={onDone}>
          ส่งให้แล้ว ปิดหน้าต่าง
        </Button>
      </div>
    );
  }
  return (
    <ConfirmAction
      title="รีเซ็ตรหัสผ่าน"
      confirmLabel="รีเซ็ตรหัสผ่าน"
      closeLabel="กลับ"
      onClose={onBack}
      onConfirm={async () => {
        const answer = await apiRequest('POST', `/api/admin/users/${user.id}/reset-password`, {
          schema: temporaryPasswordSchema,
        });
        setPassword(answer.temporaryPassword);
        onReset();
      }}
      explain={(error) =>
        isUnclear(error) ? (
          <>
            <p className="font-semibold">ระบบไม่ตอบกลับ จึงไม่มีรหัสผ่านให้ดู</p>
            <p>รหัสผ่านเดิมอาจใช้ไม่ได้แล้ว และรหัสที่ระบบเพิ่งสร้างไม่มีใครเห็น ให้กดรีเซ็ตรหัสผ่านอีกครั้งเพื่อรับรหัสใหม่</p>
          </>
        ) : null
      }
    >
      <p>
        ระบบจะสร้างรหัสผ่านชั่วคราวให้ <span className="font-semibold">{user.fullName}</span>{' '}
        แล้วแสดงให้คุณเห็นครั้งเดียว
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>รหัสผ่านเดิมจะใช้ไม่ได้ทันที และทุกอุปกรณ์จะออกจากระบบ</li>
        <li>เจ้าของบัญชีต้องตั้งรหัสผ่านใหม่เมื่อเข้าสู่ระบบครั้งแรก</li>
        <li>ระบบไม่ส่งอีเมลให้ คุณต้องส่งรหัสให้เจ้าของบัญชีเอง</li>
      </ul>
    </ConfirmAction>
  );
}
