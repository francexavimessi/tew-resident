import type { AdminVisitSchedule } from '@tew-resident/shared/schemas/visits';
import { visitSlots } from '@tew-resident/shared/visit-slots';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { slotTime } from '@/lib/visit-options';
import { uuid } from '@/test/admin-fixtures';
import { makeSchedule, makeSettings } from '@/test/settings-fixtures';

import { SettingsProvider } from './settings-state';
import { VisitScheduleForm } from './VisitScheduleForm';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

/** Thursday 24 December 2026, 11:30 in Bangkok. */
const NOW = Date.parse('2026-12-24T04:30:00Z');
let onServer: AdminVisitSchedule;
const sent = () =>
  api.request.mock.calls
    .filter(([method]) => method === 'PUT')
    .map(([, , options]) => (options as { body: object }).body);

function open(overrides: Partial<AdminVisitSchedule> = {}) {
  onServer = makeSchedule(overrides);
  render(
    <SettingsProvider settings={makeSettings()}>
      <VisitScheduleForm schedule={onServer} serverNow={NOW} />
    </SettingsProvider>,
  );
}
const day = (name: string) => screen.getByRole('group', { name });
const time = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const setTime = (name: string, value: string) =>
  fireEvent.change(time(name), { target: { value } });
const press = (name: string, within_: HTMLElement = document.body) =>
  userEvent.click(within(within_).getByRole('button', { name }));
const save = () => press('บันทึกตารางรับนัด');
const preview = () => screen.getByRole('region', { name: 'ตัวอย่าง 7 วันข้างหน้า' });
/** One line of the preview. */
const previewOf = (name: RegExp) => within(preview()).getByText(name).closest('li')!;

beforeEach(() => {
  api.request.mockReset().mockImplementation((method: string, _: string, options: object) => {
    if (method === 'PUT') onServer = { ...onServer, ...(options as { body: object }).body };
    return Promise.resolve(onServer);
  });
});

describe('VisitScheduleForm (AC-54)', () => {
  it('refuses ranges that overlap, in Thai, and sends nothing', async () => {
    open();
    await press('เพิ่มช่วงเวลา', day('จันทร์'));
    setTime('จันทร์ ช่วงที่ 2 เริ่ม', '11:00');
    setTime('จันทร์ ช่วงที่ 2 ถึง', '13:00');
    await save();
    expect(time('จันทร์ ช่วงที่ 2 เริ่ม')).toHaveAccessibleDescription(
      'ช่วง 11:00–13:00 ทับกับช่วง 10:00–12:00 ของวันเดียวกัน',
    );
    expect(time('จันทร์ ช่วงที่ 2 เริ่ม')).toHaveFocus();
    expect(preview()).toHaveTextContent('แก้เวลาที่ผิดก่อน');
    expect(sent()).toEqual([]);
  });

  it('previews the slots that visitors are offered, while it is being changed', async () => {
    open();
    // 11:30 now: only what is still to come today.
    expect(previewOf(/วันนี้/)).toHaveTextContent('ไม่เหลือรอบแล้ว');
    expect(previewOf(/^วันศุกร์/)).toHaveTextContent('10:00 11:00');

    await userEvent.clear(screen.getByLabelText(/^ความยาวแต่ละรอบ/));
    await userEvent.type(screen.getByLabelText(/^ความยาวแต่ละรอบ/), '45');
    await press('เพิ่มช่วงเวลา', day('ศุกร์'));
    setTime('ศุกร์ ช่วงที่ 2 เริ่ม', '15:00');
    setTime('ศุกร์ ช่วงที่ 2 ถึง', '16:30');
    const expected = visitSlots(
      {
        ...makeSchedule({ slotMinutes: 45 }),
        hours: [
          { weekday: 5, startTime: '10:00', endTime: '12:00' },
          { weekday: 5, startTime: '15:00', endTime: '16:30' },
        ],
      },
      new Date(NOW),
      { from: '2026-12-25', to: '2026-12-25' },
    ).map(({ startsAt }) => slotTime(startsAt.toISOString()));
    expect(expected).toEqual(['10:00', '10:45', '15:00', '15:45']);
    expect(previewOf(/^วันศุกร์/)).toHaveTextContent(expected.join(' '));
    expect(sent()).toEqual([]);
  });

  it('says why a day has no slots', () => {
    open({
      horizonDays: 3,
      hours: [{ weekday: 6, startTime: '10:00', endTime: '12:00' }],
      closures: [{ date: '2026-12-26', note: 'ทำบุญหอ' }],
    });
    expect(previewOf(/^วันศุกร์/)).toHaveTextContent('ไม่ได้ตั้งเวลารับนัดของวันนี้');
    expect(previewOf(/^วันเสาร์/)).toHaveTextContent('วันหยุด: ทำบุญหอ');
    expect(previewOf(/^วันจันทร์/)).toHaveTextContent('เกินจำนวนวันที่เปิดให้นัดล่วงหน้า');
  });

  it('replaces the hours as a whole, in order, and sends nothing else', async () => {
    open({ hours: [{ weekday: 1, startTime: '10:00', endTime: '12:00' }] });
    await press('เพิ่มช่วงเวลา', day('อาทิตย์'));
    setTime('อาทิตย์ ช่วงที่ 1 เริ่ม', '13:00');
    setTime('อาทิตย์ ช่วงที่ 1 ถึง', '15:00');
    await save();
    expect(sent()).toEqual([
      {
        hours: [
          { weekday: 0, startTime: '13:00', endTime: '15:00' },
          { weekday: 1, startTime: '10:00', endTime: '12:00' },
        ],
      },
    ]);
    expect(await screen.findByText(/^บันทึกตารางรับนัดแล้ว/)).toBeInTheDocument();
    expect(screen.queryByText('มีการแก้ไขที่ยังไม่ได้บันทึก')).toBeNull();
  });

  it('copies the times of one day to every day', async () => {
    open({ hours: [{ weekday: 1, startTime: '09:00', endTime: '11:00' }] });
    await press('ใช้เวลานี้กับทุกวัน (จันทร์)');
    await save();
    expect(sent()).toEqual([
      {
        hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          weekday,
          startTime: '09:00',
          endTime: '11:00',
        })),
      },
    ]);
  });

  it('refuses a range that is too short for one slot', async () => {
    open();
    setTime('พุธ ช่วงที่ 1 ถึง', '10:30');
    await save();
    expect(time('พุธ ช่วงที่ 1 เริ่ม')).toHaveAccessibleDescription(/สั้นกว่า 1 รอบ/);
    expect(sent()).toEqual([]);
  });

  it('wants the times of a range that was added', async () => {
    open();
    await press('เพิ่มช่วงเวลา', day('จันทร์'));
    expect(time('จันทร์ ช่วงที่ 2 เริ่ม')).not.toHaveAccessibleDescription();
    await save();
    expect(time('จันทร์ ช่วงที่ 2 เริ่ม')).toHaveAccessibleDescription(/ชั่วโมง:นาที/);
  });

  it('adds a day off, keeps those of the past, and refuses the same day twice', async () => {
    open({ closures: [{ date: '2026-01-01', note: null }] });
    expect(screen.queryByLabelText('วันหยุดที่ 1')).toBeNull();
    await press('เพิ่มวันหยุด');
    fireEvent.change(time('วันหยุดที่ 1'), { target: { value: '2026-12-25' } });
    await userEvent.type(screen.getByLabelText('หมายเหตุของวันหยุดที่ 1'), 'ปิดหอ');
    expect(previewOf(/^วันศุกร์/)).toHaveTextContent('วันหยุด: ปิดหอ');
    await press('เพิ่มวันหยุด');
    fireEvent.change(time('วันหยุดที่ 2'), { target: { value: '2026-12-25' } });
    await save();
    expect(time('วันหยุดที่ 2')).toHaveAccessibleDescription('มีวันหยุดนี้อยู่แล้ว');
    await press('ลบวันหยุดที่ 2');
    await save();
    expect(sent()).toEqual([
      {
        closures: [
          { date: '2026-01-01', note: null },
          { date: '2026-12-25', note: 'ปิดหอ' },
        ],
      },
    ]);
  });

  it.each([
    ['ความยาวแต่ละรอบ', '10', /15–180 นาที/],
    ['จำนวนนัดต่อรอบ', '0', /1–20 นัด/],
    ['เปิดให้นัดล่วงหน้า', '61', /1–60 วัน/],
  ])('refuses %s of %s', async (label, typed, message) => {
    open();
    const field = screen.getByLabelText(new RegExp(`^${label}`));
    await userEvent.clear(field);
    await userEvent.type(field, typed);
    await save();
    expect(field).toHaveAccessibleDescription(message);
    expect(sent()).toEqual([]);
  });

  it('switches viewings off, and lists the visits that no longer fit', async () => {
    open();
    api.request.mockImplementation((method: string) =>
      Promise.resolve(
        method === 'GET'
          ? onServer
          : {
              ...onServer,
              visitsEnabled: false,
              affectedVisits: [
                {
                  id: uuid(801),
                  status: 'CONFIRMED',
                  startsAt: '2026-12-25T03:00:00.000Z',
                  endsAt: '2026-12-25T04:00:00.000Z',
                  contactName: 'สมชาย ทดสอบ',
                  issue: 'VISITS_OFF',
                },
              ],
            },
      ),
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'เปิดรับนัดดูห้อง' }));
    expect(preview()).toHaveTextContent('ปิดรับนัด');
    await save();
    expect(sent()).toEqual([{ visitsEnabled: false }]);
    const link = await screen.findByRole('link', { name: /สมชาย ทดสอบ/ });
    expect(link).toHaveAttribute('href', `/admin/visits?id=${uuid(801)}`);
    expect(link.closest('li')).toHaveTextContent('ตอนนี้หอพักปิดรับนัดอยู่');
    expect(screen.getByText(/มี 1 นัดที่ไม่ตรงกับตาราง/)).toBeInTheDocument();
  });

  it('asks before it replaces the hours that another admin has just changed', async () => {
    open();
    onServer = makeSchedule({ hours: [{ weekday: 1, startTime: '08:00', endTime: '09:00' }] });
    setTime('พุธ ช่วงที่ 1 ถึง', '13:00');
    await save();
    expect(sent()).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent('จันทร์ 08:00–09:00');
    await press('ใช้ค่าล่าสุด ทิ้งที่ฉันแก้');
    expect(time('จันทร์ ช่วงที่ 1 เริ่ม')).toHaveValue('08:00');
    expect(screen.queryByLabelText('พุธ ช่วงที่ 1 ถึง')).toBeNull();
  });

  it('saves only its own change over that of another admin', async () => {
    open();
    onServer = makeSchedule({
      slotMinutes: 30,
      hours: [{ weekday: 1, startTime: '08:00', endTime: '09:00' }],
    });
    setTime('พุธ ช่วงที่ 1 ถึง', '13:00');
    await save();
    await press('บันทึกของฉันแทน');
    expect(sent().map((body) => Object.keys(body))).toEqual([['hours']]);
    expect(screen.getByLabelText(/^ความยาวแต่ละรอบ/)).toHaveValue('30');
  });

  it('saves what is typed now over that of another admin, not what was sent before', async () => {
    open();
    onServer = makeSchedule({
      slotMinutes: 30,
      hours: [{ weekday: 1, startTime: '08:00', endTime: '09:00' }],
    });
    setTime('พุธ ช่วงที่ 1 ถึง', '13:00');
    await save();
    await press('เพิ่มวันหยุด');
    // Not filled in yet: nothing is sent, and the question stays.
    await press('บันทึกของฉันแทน');
    expect(sent()).toEqual([]);
    expect(time('วันหยุดที่ 1')).toHaveFocus();
    fireEvent.change(time('วันหยุดที่ 1'), { target: { value: '2026-12-31' } });
    setTime('พุธ ช่วงที่ 1 ถึง', '14:00');
    await press('บันทึกของฉันแทน');
    expect(sent()).toEqual([
      {
        hours: makeSchedule().hours.map((range) =>
          range.weekday === 3 ? { ...range, endTime: '14:00' } : range,
        ),
        closures: [{ date: '2026-12-31', note: null }],
      },
    ]);
    expect(time('วันหยุดที่ 1')).toHaveValue('2026-12-31');
    expect(screen.getByLabelText(/^ความยาวแต่ละรอบ/)).toHaveValue('30');
    expect(screen.queryByText('มีการแก้ไขที่ยังไม่ได้บันทึก')).toBeNull();
  });

  it('keeps what was typed when it cannot be saved', async () => {
    open();
    api.request.mockRejectedValue(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
    setTime('พุธ ช่วงที่ 1 ถึง', '13:00');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('เชื่อมต่อไม่ได้');
    expect(time('พุธ ช่วงที่ 1 ถึง')).toHaveValue('13:00');
  });
});
