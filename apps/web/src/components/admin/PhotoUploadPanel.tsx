'use client';

import {
  PHOTO_CATEGORIES,
  PHOTO_CATEGORY_LABEL_TH,
  type PhotoCategory,
} from '@tew-resident/shared/photo-alt';
import { MAX_PHOTOS } from '@tew-resident/shared/schemas/photos';
import { CircleAlert, ImageOff } from 'lucide-react';
import { useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/field';

import type { PhotoUploads, UploadItem, UploadsState } from './photo-uploads';
import { PictureInput } from './PictureInput';

export interface PhotoUploadPanelProps {
  uploads: PhotoUploads;
  state: UploadsState;
  /** How many photos there are now. */
  count: number;
  onAdd: (files: File[], category: PhotoCategory) => void;
}

/** Choosing pictures, and what is becoming of each that is not stored yet. */
export function PhotoUploadPanel({ uploads, state, count, onAdd }: PhotoUploadPanelProps) {
  const [category, setCategory] = useState<PhotoCategory>('ROOM');
  const { items, isRunning, total, tooMany, stopped } = state;
  const waiting = items.filter(({ status }) => status === 'waiting').length;
  const retryable = items.filter(({ canRetry }) => canRetry).length;
  const isFull = count >= MAX_PHOTOS;

  return (
    <section aria-label="อัปโหลดรูป" className="space-y-3 rounded-xl bg-ground p-3">
      <SelectField
        name="newCategory"
        label="หมวดของรูปที่จะเพิ่ม"
        value={category}
        onChange={(event) => {
          const chosen = PHOTO_CATEGORIES.find((value) => value === event.target.value);
          if (chosen) setCategory(chosen);
        }}
      >
        {PHOTO_CATEGORIES.map((value) => (
          <option key={value} value={value}>
            {PHOTO_CATEGORY_LABEL_TH[value]}
          </option>
        ))}
      </SelectField>
      <PictureInput
        label="เพิ่มรูป"
        multiple
        disabled={isFull}
        hint={
          isFull
            ? ''
            : `เลือกได้หลายรูปพร้อมกัน ใส่ได้อีก ${MAX_PHOTOS - count} รูป (ไม่เกิน ${MAX_PHOTOS} รูป)`
        }
        onFiles={(files) => onAdd(files, category)}
      />
      {isFull ? (
        <p className="text-sm font-semibold text-ink">
          ครบ {MAX_PHOTOS} รูปแล้ว ถ้าต้องการเพิ่ม ให้ลบรูปเดิมก่อน
        </p>
      ) : null}

      {tooMany ? (
        <div role="alert" className="rounded-xl border-2 border-cta bg-surface px-3 py-2.5 text-sm">
          <p className="font-semibold text-ink">
            {tooMany.fit > 0
              ? `เลือกมา ${tooMany.chosen} รูป แต่ใส่ได้อีก ${tooMany.fit} รูป`
              : `เลือกมา ${tooMany.chosen} รูป แต่ใส่เพิ่มไม่ได้แล้ว`}
          </p>
          <p className="mb-2 text-ink">ยังไม่ได้ส่งรูปที่เพิ่งเลือก</p>
          <div className="flex flex-wrap gap-2">
            {tooMany.fit > 0 ? (
              <Button type="button" onClick={uploads.sendFitting}>
                {tooMany.fit === 1 ? 'ส่งเฉพาะรูปแรก' : `ส่ง ${tooMany.fit} รูปแรก`}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={uploads.sendNone}>
              ไม่ส่ง แล้วเลือกใหม่
            </Button>
          </div>
        </div>
      ) : null}

      <FormError error={stopped} />

      <div role="status" className="text-sm text-ink">
        {isRunning ? (
          <p className="font-semibold">
            กำลังส่งรูปที่ {total - waiting} จาก {total}
          </p>
        ) : null}
      </div>
      {isRunning ? (
        <p className="text-sm text-ink">
          เปิดหน้านี้ไว้จนส่งครบ ถ้าออกก่อน รูปที่ยังรออยู่จะไม่ถูกส่ง ส่วนรูปเดิมจะแก้ไขได้เมื่อส่งครบ
        </p>
      ) : null}

      {items.length > 0 ? (
        <ul role="list" aria-label="รูปที่กำลังเพิ่ม" className="space-y-2">
          {items.map((item) => (
            <UploadRow key={item.key} item={item} uploads={uploads} />
          ))}
        </ul>
      ) : null}
      {waiting > 1 || retryable > 1 ? (
        <div className="flex flex-wrap gap-2">
          {retryable > 1 && !isRunning ? (
            <Button type="button" onClick={() => uploads.retry()}>
              ลองใหม่ทั้ง {retryable} รูป
            </Button>
          ) : null}
          {waiting > 1 ? (
            <Button type="button" variant="secondary" onClick={uploads.removeWaiting}>
              ไม่ส่งรูปที่เหลือ
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function statusText({ status, sent, reason }: UploadItem): string {
  if (status === 'waiting') return 'รอส่ง';
  if (status === 'busy') return 'ระบบกำลังทำรูปอื่นอยู่ จะส่งให้อีกครั้งเอง';
  if (status === 'checking') return 'ระบบไม่ตอบกลับ กำลังตรวจว่ารูปเข้าไปแล้วหรือยัง';
  if (status === 'failed') return reason ?? 'ไม่สำเร็จ';
  if (sent === null) return 'กำลังส่ง';
  return sent < 1 ? `ส่งแล้ว ${percent(sent)}%` : 'ส่งครบแล้ว กำลังย่อและบันทึกรูป';
}
const percent = (sent: number) => Math.floor(sent * 100);

function UploadRow({ item, uploads }: { item: UploadItem; uploads: PhotoUploads }) {
  const { key, name, preview, status, sent, canRetry } = item;
  const hasFailed = status === 'failed';
  return (
    <li className="flex flex-wrap items-start gap-2 rounded-xl border border-line bg-surface p-2 text-sm">
      <span className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-primary-tint text-ink-muted">
        {preview === null ? (
          <ImageOff aria-hidden="true" className="size-5" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- a picture of this device, not of the site
          <img src={preview} alt="" decoding="async" className="size-full object-cover" />
        )}
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-semibold break-all text-ink">{name}</p>
        <p className="flex gap-1 text-ink">
          {hasFailed ? (
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cta" />
          ) : null}
          <span className="min-w-0">{statusText(item)}</span>
        </p>
        {status === 'sending' && sent !== null && sent < 1 ? (
          <progress
            aria-label={`ส่ง ${name}`}
            value={percent(sent)}
            max={100}
            className="h-2 w-full accent-primary"
          />
        ) : null}
      </div>
      <div className="ml-auto flex gap-1">
        {canRetry ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-label={`ลองใหม่ ${name}`}
            className="h-11"
            onClick={() => uploads.retry(key)}
          >
            ลองใหม่
          </Button>
        ) : null}
        {status === 'sending' || status === 'checking' ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={hasFailed ? `เอาออก ${name}` : `ไม่ส่ง ${name}`}
            className="h-11"
            onClick={() => uploads.remove(key)}
          >
            {hasFailed ? 'เอาออก' : 'ไม่ส่ง'}
          </Button>
        )}
      </div>
    </li>
  );
}
