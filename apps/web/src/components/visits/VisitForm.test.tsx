import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { readVisitDraft } from '@/lib/visit-draft';
import { CONTACT, REQUEST_ID } from '@/test/booker-fixtures';
import { fakeTurnstile, TEST_SITE_KEY } from '@/test/fake-turnstile';
import { makeFloor, makeRoom } from '@/test/room-fixtures';
import { makeOptions, makeSlot } from '@/test/visit-fixtures';

import { useVisitOptions } from './use-visit-options';
import { VisitForm } from './VisitForm';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));

const requested = {
  verificationId: REQUEST_ID,
  maskedEmail: 'so***@example.com',
  resendAvailableAt: '2026-12-24T03:01:00.000Z',
};
const options = makeOptions();
let turnstile: ReturnType<typeof fakeTurnstile>;
/** What the API says now, for the form that reads it again. */
let fresh: { rooms: string[]; slots: typeof options.slots };
let send: () => Promise<unknown>;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/visit');
  turnstile = fakeTurnstile();
  fresh = { rooms: options.rooms.map(({ number }) => number), slots: options.slots };
  send = () => Promise.resolve(requested);
  mocks.apiRequest.mockReset().mockImplementation((_: string, path: string) => {
    if (path === '/api/public/visit-requests') return send();
    if (path === '/api/public/visit-slots') return Promise.resolve({ slots: fresh.slots });
    if (path === '/api/public/rooms?available=1') {
      const floor = makeFloor(
        3,
        fresh.rooms.map((number) => makeRoom({ number })),
      );
      return Promise.resolve({
        floors: [floor],
        summary: { availableCount: 1, totalCount: 1 },
        floorOptions: [],
      });
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});
afterEach(() => {
  delete window.turnstile;
});

type Props = Omit<ComponentProps<typeof VisitForm>, 'options' | 'reload'>;
function Form(props: Props) {
  const { options: now, reload } = useVisitOptions(options);
  return now && <VisitForm {...props} options={now} reload={reload} />;
}
function setup(room?: string) {
  const onRequested = vi.fn();
  const view = render(
    <Form room={room} siteKey={TEST_SITE_KEY} contact={CONTACT} onRequested={onRequested} />,
  );
  return { onRequested, ...view };
}
const field = (name: RegExp | string) => screen.getByLabelText<HTMLInputElement>(name);
const consent = () => screen.getByRole('checkbox', { name: /ยินยอม/ });
const room = (number: string) => screen.getByRole('checkbox', { name: new RegExp(`^${number}`) });
const slot = (name: RegExp) => screen.getByRole('radio', { name });
const submit = () => screen.getByRole('button', { name: 'ส่งคำขอนัดดูห้อง' });
const sent = () =>
  mocks.apiRequest.mock.calls.filter(([, path]) => path === '/api/public/visit-requests');

async function fill() {
  const user = userEvent.setup();
  await user.click(slot(/^15:00/));
  await user.type(field('ชื่อ-นามสกุล'), 'สมหญิง ใจดี');
  await user.type(field('เบอร์โทรศัพท์'), '081-234-5678');
  await user.type(field('อีเมล'), 'Somying@Example.com');
  await user.click(consent());
  return user;
}

describe('VisitForm', () => {
  it('cannot be sent until Turnstile has passed (AC-50)', async () => {
    setup();
    expect(submit()).toBeDisabled();
    await turnstile.pass();
    expect(submit()).toBeEnabled();
  });

  it('sends the rooms, the start of the slot and the contact as JSON', async () => {
    const { onRequested } = setup('301');
    await turnstile.pass('abc');
    const user = await fill();
    await user.click(screen.getByRole('button', { name: 'เลือกห้องอื่นเพิ่ม' }));
    await user.click(room('302'));
    await user.type(field(/ฝากถึงหอพัก/), 'มา 2 คน');
    await user.click(submit());
    await vi.waitFor(() => expect(onRequested).toHaveBeenCalled());
    const body = (sent()[0]?.[2] as { body: { roomNumbers: string[] } }).body;
    expect({ ...body, roomNumbers: [...body.roomNumbers].sort() }).toEqual({
      slotStartsAt: options.slots[0]!.startsAt,
      roomNumbers: ['301', '302'],
      contactName: 'สมหญิง ใจดี',
      contactPhone: expect.stringMatching(/^0812345678$|^\+66812345678$/),
      contactEmail: expect.stringMatching(/^somying@example\.com$/i),
      note: 'มา 2 คน',
      consent: true,
      turnstileToken: 'abc',
    });
    expect(onRequested).toHaveBeenCalledWith(
      expect.objectContaining({ verificationId: REQUEST_ID, subject: '' }),
    );
    expect(turnstile.reset).toHaveBeenCalled();
  });

  it('says in Thai what is missing, and never ticks the consent itself (AC-48)', async () => {
    setup();
    await turnstile.pass();
    expect(consent()).not.toBeChecked();
    await userEvent.click(submit());
    for (const label of ['ชื่อ-นามสกุล', 'เบอร์โทรศัพท์', 'อีเมล']) {
      expect(field(label)).toHaveAccessibleDescription(/[ก-๙]/);
      expect(field(label)).toBeInvalid();
    }
    expect(room('301')).toHaveAccessibleDescription(/กรุณาเลือกห้อง/);
    expect(screen.getByText('กรุณาเลือกรอบนัด')).toBeVisible();
    expect(consent()).toHaveAccessibleDescription(/กรุณายินยอม/);
    expect(room('401')).toHaveFocus();
    expect(sent()).toHaveLength(0);
    expect(turnstile.reset).not.toHaveBeenCalled();
  });

  it('has the room of the link chosen, however it is typed, or says that it is not free', () => {
    const { unmount } = setup('301');
    expect(room('301')).toBeChecked();
    unmount();
    setup('999');
    expect(screen.getByText(/ห้อง 999 นัดดูไม่ได้ในตอนนี้/)).toBeVisible();
  });

  it('says before sending that a viewing does not hold the room (AC-55)', () => {
    setup('301');
    expect(screen.getByText(/นัดดูห้องไม่ล็อกห้อง/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'จองห้องนี้' })).toHaveAttribute(
      'href',
      '/rooms/301/book',
    );
  });

  it('keeps everything when the slot was taken meanwhile, and shows the free ones now', async () => {
    const { onRequested } = setup('301');
    await turnstile.pass();
    const user = await fill();
    fresh.slots = [makeSlot('2026-12-24', '15:00', 0), makeSlot('2026-12-24', '16:00', 1)];
    const message = 'รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น';
    send = () => Promise.reject(new ApiError(409, 'SLOT_FULL', message, { slotStartsAt: message }));
    await user.click(submit());
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByRole('radiogroup', { name: /รอบ/ })).toHaveFocus();
    expect(slot(/^15:00/)).toBeDisabled();
    expect(field('ชื่อ-นามสกุล')).toHaveValue('สมหญิง ใจดี');
    expect(room('301')).toBeChecked();
    expect(consent()).toBeChecked();
    expect(onRequested).not.toHaveBeenCalled();

    await user.click(slot(/^16:00/));
    // It would now be about the wrong slot.
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    send = () => Promise.resolve(requested);
    await turnstile.pass('new');
    await user.click(submit());
    await vi.waitFor(() => expect(onRequested).toHaveBeenCalled());
  });

  it('takes out a room that was booked meanwhile, and keeps the others', async () => {
    setup('301');
    await turnstile.pass();
    const user = await fill();
    await user.click(screen.getByRole('button', { name: 'เลือกห้องอื่นเพิ่ม' }));
    await user.click(room('302'));
    fresh.rooms = ['302', '303'];
    const message = 'ห้อง 301 ไม่ว่างแล้ว กรุณาเลือกห้องอื่น';
    send = () =>
      Promise.reject(new ApiError(409, 'ROOM_NOT_AVAILABLE', message, { roomNumbers: message }));
    await user.click(submit());
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: /^301/ })).not.toBeInTheDocument();
    expect(room('302')).toBeChecked();
    expect(slot(/^15:00/)).toBeChecked();
  });

  it('says how long to wait when too many requests were sent', async () => {
    send = () =>
      Promise.reject(new ApiError(429, 'RATE_LIMITED', 'ส่งคำขอบ่อยเกินไป', undefined, 5400));
    setup('301');
    await turnstile.pass();
    const user = await fill();
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('1 ชั่วโมง 30 นาที');
  });

  it('says to look at the email first when no answer came', async () => {
    send = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));
    setup('301');
    await turnstile.pass();
    const user = await fill();
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('อีเมล');
    expect(sent()).toHaveLength(1);
  });

  it('is as it was after a reload, but for the consent', async () => {
    const first = setup('301');
    await turnstile.pass();
    const user = await fill();
    await user.click(screen.getByRole('radio', { name: /พรุ่งนี้/ }));
    await user.click(slot(/^10:00/));
    await user.type(field(/ฝากถึงหอพัก/), 'มา 2 คน');
    first.unmount();
    setup('301');
    expect(room('301')).toBeChecked();
    expect(slot(/^10:00/)).toBeChecked();
    expect(field('ชื่อ-นามสกุล')).toHaveValue('สมหญิง ใจดี');
    expect(field(/ฝากถึงหอพัก/)).toHaveValue('มา 2 คน');
    expect(consent()).not.toBeChecked();
    expect(localStorage).toHaveLength(0);
    expect(JSON.stringify(readVisitDraft())).not.toMatch(/token|consent/i);
  });

  it('adds the room of a second link to those chosen before, and keeps out one that was unticked', async () => {
    window.history.replaceState(null, '', '/visit?room=301');
    const first = setup('301');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'เลือกห้องอื่นเพิ่ม' }));
    await user.click(room('302'));
    await user.click(room('301'));
    // A reload must not tick it again.
    expect(window.location.search).toBe('');
    first.unmount();
    setup('303');
    expect(room('302')).toBeChecked();
    expect(room('303')).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /^301/ })).not.toBeInTheDocument();
  });

  it('reads the slots again when somebody comes back to the page later', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      setup('301');
      fresh.slots = [makeSlot('2026-12-24', '16:00', 1)];
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
      expect(mocks.apiRequest).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + 5 * 60_000);
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
      expect(await screen.findByRole('radio', { name: /^16:00/ })).toBeEnabled();
      expect(screen.queryByRole('radio', { name: /^15:00/ })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
