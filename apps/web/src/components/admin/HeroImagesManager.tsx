'use client';

import {
  heroImageFieldsSchema,
  type Settings,
  settingsSchema,
} from '@tew-resident/shared/schemas/settings';
import { Pencil, Trash2 } from 'lucide-react';
import Image from 'next/image';
import { useRef, useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { useApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { sendOnce } from '@/lib/api/send-once';

import { AdminDialog } from './AdminDialog';
import { ConfirmAction } from './ItemDialogParts';
import { PictureInput } from './PictureInput';
import { NO_NOTICE } from './ResultBar';
import { ChosenPreview, Problem } from './SettingPicture';
import { readSettings, useSettings, useUnsaved } from './settings-state';
import { SortableList } from './SortableList';
import { StepForm } from './StepForm';
import { useSavedOrder } from './use-saved-order';
import { useSettingsUpload } from './use-settings-upload';

const PATH = '/api/admin/settings/hero-images';
type HeroImage = Settings['heroImages'][number];
const ALT_LABEL = 'ในรูปมีอะไร';
const ALT_HINT = 'เช่น ด้านหน้าหอพักตอนเช้า โปรแกรมอ่านหน้าจอและ Google ใช้ข้อความนี้ ผู้ชมทั่วไปไม่เห็น';

/** The pictures of the dorm itself (AC-31). The first is the large one on the home page. */
export function HeroImagesManager() {
  const { settings, onSettings, say } = useSettings();
  const { heroImages } = settings;
  const [open, setOpen] = useState<{ step: 'edit' | 'remove'; image: HeroImage } | null>(null);
  const upload = useSettingsUpload();
  const [altError, setAltError] = useState<string>();
  const alt = useRef<HTMLInputElement>(null);
  useUnsaved('รูปหอพัก', upload.chosen !== null);

  const order = useSavedOrder({
    items: heroImages,
    save: async (ids) => {
      say(NO_NOTICE);
      const saved = await sendOnce(
        () => apiRequest('PUT', `${PATH}/order`, { body: { ids }, schema: settingsSchema }),
        async () => {
          const now = await readSettings();
          return now.heroImages.map(({ id }) => id).join() === ids.join() ? now : undefined;
        },
      );
      onSettings(saved);
      return saved.heroImages;
    },
    onSaved: () => undefined,
    onChangedElsewhere: async () => onSettings(await readSettings()),
  });

  function add() {
    const parsed = heroImageFieldsSchema.safeParse({ altText: alt.current?.value });
    setAltError(parsed.error?.issues[0]?.message);
    if (!parsed.success) {
      alt.current?.focus();
      return;
    }
    const known = new Set(heroImages.map(({ id }) => id));
    const { altText } = parsed.data;
    void upload.send(
      'POST',
      PATH,
      { altText },
      (now) => now.heroImages.some((image) => !known.has(image.id) && image.altText === altText),
      'เพิ่มรูปหอพักแล้ว',
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">
        รูปแรกคือรูปใหญ่ในหน้าแรก และรูปที่ขึ้นเมื่อแชร์ลิงก์ของเว็บ รูปอื่นใช้บอก Google เท่านั้น ยังไม่แสดงบนเว็บ
      </p>
      {heroImages.length > 0 ? (
        <SortableList
          label="รูปหอพัก รูปแรกคือรูปใหญ่ในหน้าแรก"
          items={order.ordered}
          nameOf={({ altText }, index) => `รูปที่ ${index + 1} (${altText})`}
          onReorder={(ids) => void order.reorder(ids)}
        >
          {(image, index, { handle, moveButtons }) => (
            <div className="flex flex-wrap items-center gap-2 p-2 sm:flex-nowrap">
              {handle}
              <div className="relative h-15 w-20 shrink-0 overflow-hidden rounded-lg bg-primary-tint">
                <Image
                  src={image.src}
                  alt={image.altText}
                  fill
                  sizes="80px"
                  className="object-cover"
                />
              </div>
              <div className="min-w-0 flex-1 basis-28 text-sm">
                {index === 0 ? <p className="font-semibold text-ink">รูปใหญ่ในหน้าแรก</p> : null}
                <p className="break-words text-ink-muted">{image.altText}</p>
              </div>
              <div className="ml-auto flex items-center max-sm:flex-wrap">
                {moveButtons}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="ml-1 h-11"
                  aria-label={`แก้ไข รูปที่ ${index + 1}`}
                  aria-haspopup="dialog"
                  onClick={() => setOpen({ step: 'edit', image })}
                >
                  <Pencil aria-hidden="true" />
                  แก้ไข
                </Button>
              </div>
            </div>
          )}
        </SortableList>
      ) : (
        <p className="text-sm font-semibold text-ink">ยังไม่มีรูปหอพัก</p>
      )}
      <FormError error={order.error} />
      {upload.chosen ? (
        <ChosenPreview picture={upload.chosen} upload={upload} sendLabel="เพิ่มรูปนี้" onSend={add}>
          <TextField
            ref={alt}
            name="altText"
            label={ALT_LABEL}
            autoComplete="off"
            hint={ALT_HINT}
            error={altError}
          />
        </ChosenPreview>
      ) : (
        <>
          <PictureInput
            label={heroImages.length > 0 ? 'เพิ่มรูปหอพัก' : 'เลือกรูปหอพัก'}
            hint="ใช้รูปแนวนอนที่เห็นอาคารหรือส่วนกลาง"
            onFiles={([file]) => {
              setAltError(undefined);
              if (file) void upload.choose(file);
            }}
          />
          <Problem text={upload.problem} />
        </>
      )}
      <AdminDialog isOpen={open !== null} onClose={() => setOpen(null)}>
        {open?.step === 'edit' ? (
          <EditText
            image={open.image}
            onSaved={(saved) => {
              onSettings(saved);
              setOpen(null);
              say({ message: 'บันทึกคำอธิบายรูปแล้ว' });
            }}
            onRemove={() => setOpen({ step: 'remove', image: open.image })}
          />
        ) : open ? (
          <ConfirmAction
            title="ลบรูปหอพัก"
            confirmLabel="ลบถาวร"
            closeLabel="กลับ"
            onClose={() => setOpen({ step: 'edit', image: open.image })}
            onConfirm={async () => {
              const { id } = open.image;
              const saved = await sendOnce(
                () => apiRequest('DELETE', `${PATH}/${id}`, { schema: settingsSchema }),
                async () => {
                  const now = await readSettings();
                  return now.heroImages.some((image) => image.id === id) ? undefined : now;
                },
              );
              onSettings(saved);
              setOpen(null);
              say({ message: 'ลบรูปหอพักแล้ว' });
            }}
          >
            <p>
              “{open.image.altText}” จะหายจากเว็บและกู้คืนไม่ได้ ถ้าเป็นรูปแรก รูปถัดไปจะขึ้นเป็นรูปใหญ่ในหน้าแรกแทน
            </p>
          </ConfirmAction>
        ) : null}
      </AdminDialog>
    </div>
  );
}

function EditText({
  image,
  onSaved,
  onRemove,
}: {
  image: HeroImage;
  onSaved: (settings: Settings) => void;
  onRemove: () => void;
}) {
  const form = useApiForm({
    schema: heroImageFieldsSchema,
    send: async (body) =>
      onSaved(
        await sendOnce(
          () => apiRequest('PATCH', `${PATH}/${image.id}`, { body, schema: settingsSchema }),
          async () => {
            const now = await readSettings();
            const isSaved = now.heroImages.some(
              ({ id, altText }) => id === image.id && altText === body.altText,
            );
            return isSaved ? now : undefined;
          },
        ),
      ),
  });
  return (
    <div className="space-y-3">
      <StepForm form={form} title="แก้ไขรูปหอพัก" submitLabel="บันทึก">
        <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-primary-tint">
          <Image src={image.src} alt="" fill sizes="544px" className="object-cover" />
        </div>
        <TextField
          name="altText"
          label={ALT_LABEL}
          autoComplete="off"
          hint={ALT_HINT}
          defaultValue={image.altText}
          error={form.errors.altText}
        />
      </StepForm>
      <div className="border-t border-line pt-3">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            if (!form.isSending) onRemove();
          }}
        >
          <Trash2 aria-hidden="true" />
          ลบรูปนี้
        </Button>
      </div>
    </div>
  );
}
