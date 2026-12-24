import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { makeOptions, makeSlot } from '@/test/visit-fixtures';

import { DateChips } from './DateChips';
import { SlotPicker } from './SlotPicker';
import { slotDays } from '@/lib/visit-options';

const { slots, today } = makeOptions();
const days = slotDays(slots);

describe('SlotPicker', () => {
  const setup = (props = {}) => {
    const onChange = vi.fn();
    render(
      <SlotPicker
        day="2026-12-24"
        slots={days[0]!.slots}
        value={null}
        onChange={onChange}
        {...props}
      />,
    );
    return onChange;
  };

  it('tells the length of the slots, not that of one that was taken when they were longer', () => {
    const [first, ...others] = days[0]!.slots;
    const later = new Date(Date.parse(first!.endsAt) + 30 * 60_000).toISOString();
    setup({ slots: [{ ...first!, endsAt: later }, ...others] });
    expect(screen.getByText('รอบละ 30 นาที')).toBeVisible();
  });

  it('says how many places are left', async () => {
    const onChange = setup();
    expect(screen.getByRole('radiogroup', { name: /24 ธ\.ค\./ })).toBeVisible();
    const free = screen.getByRole('radio', { name: '15:00 น. เหลือ 2 ที่' });
    await userEvent.click(free);
    expect(onChange).toHaveBeenCalledWith(slots[0]!.startsAt);
  });

  it('shows a full slot, reads it out as full, and does not let anybody choose it (AC-54)', async () => {
    const onChange = setup();
    const full = screen.getByRole('radio', { name: '15:30 น. เต็ม' });
    expect(full).toBeDisabled();
    await userEvent.click(full);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('can take the focus with its error, also when its first slot is full', () => {
    setup({ slots: [slots[1]], error: 'กรุณาเลือกรอบนัด' });
    const group = screen.getByRole('radiogroup');
    expect(group).toHaveAccessibleDescription(/กรุณาเลือกรอบนัด/);
    expect(group).toBeInvalid();
    group.focus();
    expect(group).toHaveFocus();
  });
});

describe('DateChips', () => {
  it('offers the days with viewings, and none that is full', async () => {
    const onChange = vi.fn();
    render(<DateChips days={days} today={today} value="2026-12-24" onChange={onChange} />);
    expect(screen.getByRole('radio', { name: 'วันนี้ 24 ธ.ค.' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'เสาร์ 26 ธ.ค. เต็ม' })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'พรุ่งนี้ 25 ธ.ค.' }));
    expect(onChange).toHaveBeenCalledWith('2026-12-25');
  });

  it('shows two weeks first, and later days when they are wanted', async () => {
    const many = slotDays(
      Array.from({ length: 20 }, (_, i) =>
        makeSlot(`2027-01-${String(i + 1).padStart(2, '0')}`, '10:00'),
      ),
    );
    render(<DateChips days={many} today={today} value="2027-01-01" onChange={vi.fn()} />);
    expect(screen.getAllByRole('radio')).toHaveLength(15);
    await userEvent.click(screen.getByRole('button', { name: 'ดูวันถัดไป' }));
    expect(screen.getAllByRole('radio')).toHaveLength(20);
  });
});
