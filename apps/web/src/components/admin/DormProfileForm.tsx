'use client';

import { settingsChangesSchema } from '@tew-resident/shared/schemas/settings';
import { z } from 'zod';

import { EmailField, TextAreaField, TextField } from '@/components/ui/field';

import { positionSchema } from './setting-fields';
import { type FieldTexts, SettingsForm } from './SettingsForm';

const {
  dormName,
  tagline,
  description,
  addressLine,
  subdistrict,
  district,
  province,
  postalCode,
  mapUrl,
  contactPhone,
  lineId,
  contactEmail,
} = settingsChangesSchema.shape;

const schema = z
  .object({
    dormName,
    tagline,
    description,
    contactPhone,
    lineId,
    contactEmail,
    addressLine,
    subdistrict,
    district,
    province,
    postalCode,
    mapUrl,
    position: positionSchema,
  })
  .transform(({ position, ...rest }) => ({ ...rest, ...position }));

const TEXTS: FieldTexts = {
  dormName: { label: 'ชื่อหอพัก' },
  tagline: { label: 'คำโปรย' },
  description: { label: 'คำอธิบายหอพัก' },
  contactPhone: { label: 'เบอร์โทร' },
  lineId: { label: 'LINE' },
  contactEmail: { label: 'อีเมลติดต่อหอพัก' },
  addressLine: { label: 'ที่อยู่' },
  subdistrict: { label: 'แขวง/ตำบล' },
  district: { label: 'เขต/อำเภอ' },
  province: { label: 'จังหวัด' },
  postalCode: { label: 'รหัสไปรษณีย์' },
  mapUrl: { label: 'ลิงก์แผนที่' },
  geoLat: { label: 'พิกัด (ละติจูด)' },
  geoLng: { label: 'พิกัด (ลองจิจูด)' },
};

/** What the public pages, search engines and emails say about the dorm (AC-31). */
export function DormProfileForm() {
  return (
    <SettingsForm name="ข้อมูลหอพัก" schema={schema} texts={TEXTS}>
      {({ errors, saved }) => (
        <>
          <TextField
            name="dormName"
            label="ชื่อหอพัก"
            autoComplete="off"
            hint="แสดงบนทุกหน้า ในผลค้นหาของ Google และในอีเมลถึงลูกค้า"
            defaultValue={saved.dormName}
            error={errors.dormName}
          />
          <TextField
            name="tagline"
            label="คำโปรย"
            autoComplete="off"
            hint="ประโยคสั้น ๆ ใต้ชื่อหอพักในหน้าแรก เช่น ห้องสะอาด ใกล้รถไฟฟ้า เว้นว่างได้"
            defaultValue={saved.tagline ?? ''}
            error={errors.tagline}
          />
          <TextAreaField
            name="description"
            label="คำอธิบายหอพัก"
            rows={5}
            hint="แสดงในหน้าแรก เว้นว่างได้"
            defaultValue={saved.description ?? ''}
            error={errors.description}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="contactPhone"
              label="เบอร์โทร"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              hint="ใช้กับปุ่มโทรบนเว็บ"
              defaultValue={saved.contactPhone ?? ''}
              error={errors.contactPhone}
            />
            <TextField
              name="lineId"
              label="LINE"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              hint="LINE ID เช่น @mydorm หรือลิงก์ https:// ใช้กับปุ่ม LINE บนเว็บ"
              defaultValue={saved.lineId ?? ''}
              error={errors.lineId}
            />
          </div>
          <EmailField
            name="contactEmail"
            label="อีเมลติดต่อหอพัก"
            autoComplete="off"
            hint="แสดงในอีเมลที่ระบบส่งถึงลูกค้า เว้นว่างได้"
            defaultValue={saved.contactEmail ?? ''}
            error={errors.contactEmail}
          />
          <TextField
            name="addressLine"
            label="ที่อยู่"
            autoComplete="off"
            hint="เลขที่ ซอย และถนน"
            defaultValue={saved.addressLine ?? ''}
            error={errors.addressLine}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="subdistrict"
              label="แขวง/ตำบล"
              autoComplete="off"
              defaultValue={saved.subdistrict ?? ''}
              error={errors.subdistrict}
            />
            <TextField
              name="district"
              label="เขต/อำเภอ"
              autoComplete="off"
              defaultValue={saved.district ?? ''}
              error={errors.district}
            />
            <TextField
              name="province"
              label="จังหวัด"
              autoComplete="off"
              defaultValue={saved.province ?? ''}
              error={errors.province}
            />
            <TextField
              name="postalCode"
              label="รหัสไปรษณีย์"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={saved.postalCode ?? ''}
              error={errors.postalCode}
            />
          </div>
          <TextField
            name="mapUrl"
            label="ลิงก์แผนที่"
            type="url"
            inputMode="url"
            autoComplete="off"
            hint="ใน Google Maps เปิดหน้าของหอพัก กดแชร์ แล้วคัดลอกลิงก์มาวาง"
            defaultValue={saved.mapUrl ?? ''}
            error={errors.mapUrl}
          />
          <TextField
            name="position"
            label="พิกัด"
            autoComplete="off"
            hint="ใน Google Maps กดค้างหรือคลิกขวาที่ตัวหอพัก แล้วคัดลอกตัวเลขคู่มาวาง Google ใช้บอกตำแหน่งของหอพัก"
            defaultValue={
              saved.geoLat === null || saved.geoLng === null
                ? ''
                : `${saved.geoLat}, ${saved.geoLng}`
            }
            error={errors.position}
          />
        </>
      )}
    </SettingsForm>
  );
}
