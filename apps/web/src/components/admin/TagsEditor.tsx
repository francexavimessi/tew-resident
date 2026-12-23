'use client';

import {
  newRoomTagSchema,
  type RoomTag,
  roomTagSchema,
} from '@tew-resident/shared/schemas/catalog';

import { TextField } from '@/components/ui/field';

import { type Catalog, CatalogEditor } from './CatalogEditor';

const catalog: Catalog<RoomTag, { label: string }> = {
  path: '/api/admin/room-tags',
  noun: 'จุดเด่น',
  itemSchema: roomTagSchema,
  formSchema: newRoomTagSchema,
  nameOf: ({ label }) => label,
  usedBy: ({ roomCount }) => roomCount,
  fields: ({ item, errors }) => (
    <TextField
      name="label"
      label="ข้อความ"
      autoComplete="off"
      hint="คำสั้น ๆ ที่แสดงบนการ์ดห้อง เช่น วิวดี หรือ ใกล้ลิฟต์"
      defaultValue={item?.label}
      error={errors.label}
    />
  ),
  summary: ({ label, archived, roomCount }) => (
    <>
      <p className="font-semibold">{label}</p>
      <p className="text-sm text-ink-muted">
        {archived ? 'เลิกใช้แล้ว · ' : ''}
        {roomCount > 0 ? `ใช้กับ ${roomCount} ห้อง` : 'ยังไม่มีห้องที่ใช้'}
      </p>
    </>
  ),
  removal: ({ roomCount }) =>
    roomCount > 0 ? (
      <p>
        มี {roomCount} ห้องใช้จุดเด่นนี้ (นับห้องในที่เก็บด้วย) เมื่อเลิกใช้ จุดเด่นนี้จะไม่แสดงบนเว็บและเลือกให้ห้องอื่นไม่ได้
        นำกลับมาใช้ได้ทุกเมื่อ
      </p>
    ) : (
      <p>ไม่มีห้องใช้จุดเด่นนี้ ลบแล้วกู้คืนไม่ได้ แต่เพิ่มใหม่ได้</p>
    ),
};

/** The highlight tags that rooms can be given. */
export const TagsEditor = ({ tags }: { tags: readonly RoomTag[] }) => (
  <CatalogEditor
    catalog={catalog}
    items={tags}
    emptyText="เพิ่มคำสั้น ๆ เช่น วิวดี หรือ ใกล้ลิฟต์ แล้วไปเลือกให้แต่ละห้องที่หน้าห้อง"
  />
);
