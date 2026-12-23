'use client';

import { type Settings, settingsSchema } from '@tew-resident/shared/schemas/settings';
import { Trash2 } from 'lucide-react';
import Image from 'next/image';
import { type ReactNode, useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { sendOnce } from '@/lib/api/send-once';

import { ConfirmDialog } from './ConfirmDialog';
import { PictureInput } from './PictureInput';
import { readSettings, useSettings, useUnsaved } from './settings-state';
import { type ChosenPicture, useSettingsUpload } from './use-settings-upload';

interface Kind {
  name: string;
  method: 'POST' | 'PUT';
  path: `/api/admin/settings/${string}`;
  srcOf: (settings: Settings) => string | null;
  hint: string;
  /** To look at before it is used. */
  check: string;
  removal: string;
  saved: string;
  removed: string;
}

const KINDS = {
  logo: {
    name: 'โลโก้',
    method: 'POST',
    path: '/api/admin/settings/logo',
    srcOf: ({ logo }) => logo?.src ?? null,
    hint: 'รูปสี่เหลี่ยมจัตุรัสดูดีที่สุด',
    check: 'ดูว่าโลโก้ชัดและไม่ถูกตัด',
    removal: 'เว็บจะแสดงเฉพาะชื่อหอพักแทนโลโก้ ลบแล้วกู้คืนไม่ได้ แต่อัปโหลดใหม่ได้',
    saved: 'บันทึกโลโก้แล้ว',
    removed: 'ลบโลโก้แล้ว',
  },
  qr: {
    name: 'รูป QR',
    method: 'PUT',
    path: '/api/admin/settings/payment-qr',
    srcOf: ({ paymentQrUrl }) => paymentQrUrl,
    hint: 'ใช้รูป QR ที่บันทึกจากแอปธนาคารของหอพัก',
    check: 'ระบบอ่าน QR ไม่ได้ ก่อนใช้รูปนี้ ให้สแกนด้วยแอปธนาคารแล้วดูว่าขึ้นชื่อบัญชีของหอพัก',
    removal: 'ลูกค้าจะไม่เห็น QR อีก แต่ยังเห็นเลขบัญชีและพร้อมเพย์ที่ตั้งไว้ ลบแล้วกู้คืนไม่ได้ แต่อัปโหลดใหม่ได้',
    saved: 'บันทึกรูป QR แล้ว',
    removed: 'ลบรูป QR แล้ว',
  },
} as const satisfies Record<string, Kind>;

/** The logo of the site or the QR picture of payments: one picture that can be replaced (AC-44). */
export function SettingPicture({ kind }: { kind: keyof typeof KINDS }) {
  const { name, method, path, srcOf, hint, check, removal, saved, removed } = KINDS[kind];
  const { settings, onSettings, say } = useSettings();
  const src = srcOf(settings);
  const upload = useSettingsUpload();
  const [isAsking, setAsking] = useState(false);
  useUnsaved(name, upload.chosen !== null);

  return (
    <div className="space-y-3">
      {src ? (
        <Framed>
          {kind === 'logo' ? (
            <Image src={src} alt={`${name} ที่ใช้อยู่`} fill sizes="160px" className="object-contain" />
          ) : (
            // Private: the image optimizer has no session, and must not cache it.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt={`${name} ที่ใช้อยู่`} className="size-full object-contain" />
          )}
        </Framed>
      ) : (
        <p className="text-sm text-ink-muted">ยังไม่มี{name}</p>
      )}
      {upload.chosen ? (
        <ChosenPreview
          picture={upload.chosen}
          upload={upload}
          sendLabel="ใช้รูปนี้"
          onSend={() =>
            void upload.send(
              method,
              path,
              {},
              (now) => srcOf(now) !== null && srcOf(now) !== src,
              saved,
            )
          }
        >
          <p className="text-sm font-semibold text-ink">{check}</p>
        </ChosenPreview>
      ) : (
        <>
          <PictureInput
            label={src ? `เปลี่ยน${name}` : `เลือก${name}`}
            hint={hint}
            onFiles={([file]) => {
              if (file) void upload.choose(file);
            }}
          />
          <Problem text={upload.problem} />
        </>
      )}
      {src && !upload.chosen ? (
        <Button type="button" variant="ghost" onClick={() => setAsking(true)}>
          <Trash2 aria-hidden="true" />
          ลบ{name}
        </Button>
      ) : null}
      <ConfirmDialog
        isOpen={isAsking}
        title={`ลบ${name}`}
        confirmLabel="ลบถาวร"
        onClose={() => setAsking(false)}
        onConfirm={async () => {
          const now = await sendOnce(
            () => apiRequest('DELETE', path, { schema: settingsSchema }),
            async () => {
              const latest = await readSettings();
              return srcOf(latest) === null ? latest : undefined;
            },
          );
          onSettings(now);
          say({ message: removed });
          setAsking(false);
        }}
      >
        <p>{removal}</p>
      </ConfirmDialog>
    </div>
  );
}

const Framed = ({ children }: { children: ReactNode }) => (
  <div className="relative size-40 overflow-hidden rounded-xl border border-line bg-white p-2">
    {children}
  </div>
);

export const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <div role="alert">
      <FieldError id="picture-problem">{text}</FieldError>
    </div>
  ) : null;

/** What was chosen but not sent yet, with the ways to go on. */
export function ChosenPreview({
  picture,
  upload: { progress, error, drop },
  sendLabel,
  onSend,
  children,
}: {
  picture: ChosenPicture;
  upload: ReturnType<typeof useSettingsUpload>;
  sendLabel: string;
  onSend: () => void;
  children: ReactNode;
}) {
  const isSending = progress !== null;
  return (
    <div className="space-y-3 rounded-2xl border-2 border-primary bg-primary-tint p-4">
      <p className="text-sm font-semibold text-ink">รูปที่เลือก ยังไม่ได้บันทึก</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- a file of this device */}
      <img
        src={picture.url}
        alt={`รูปที่เลือก ${picture.file.name}`}
        className="max-h-72 max-w-full rounded-xl border border-line bg-white object-contain"
      />
      {children}
      <FormError error={error} />
      <p role="status" className="text-sm font-semibold text-ink">
        {progress}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          aria-disabled={isSending || undefined}
          className="aria-disabled:opacity-60"
          onClick={onSend}
        >
          {sendLabel}
        </Button>
        {isSending ? null : (
          <Button type="button" variant="secondary" onClick={drop}>
            ไม่ใช้รูปนี้
          </Button>
        )}
      </div>
    </div>
  );
}
