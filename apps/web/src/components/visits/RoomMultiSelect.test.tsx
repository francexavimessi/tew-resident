import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, useState } from 'react';
import { describe, expect, it } from 'vitest';

import { makeOptions } from '@/test/visit-fixtures';

import { RoomMultiSelect } from './RoomMultiSelect';

const { rooms } = makeOptions();

function Picker({
  selected: initial = [],
  ...props
}: Partial<Omit<ComponentProps<typeof RoomMultiSelect>, 'onChange'>>) {
  const [selected, setSelected] = useState<readonly string[]>(initial);
  return <RoomMultiSelect rooms={rooms} {...props} selected={selected} onChange={setSelected} />;
}
const room = (number: string) => screen.getByRole('checkbox', { name: new RegExp(`^${number}`) });
const boxes = () => screen.getAllByRole('checkbox');

describe('RoomMultiSelect', () => {
  it('lists the free rooms by floor, with type and rent', () => {
    render(<Picker />);
    const floor = screen.getByRole('list', { name: 'ชั้น 3' });
    expect(within(floor).getAllByRole('checkbox')).toHaveLength(6);
    expect(room('401')).toHaveAccessibleName(/แอร์.*4,500 บาท/);
    expect(screen.getByRole('group', { name: /ห้องที่อยากดู/ })).toBeVisible();
  });

  it('lets nobody choose more than 5 rooms, and says why', async () => {
    const user = userEvent.setup();
    render(<Picker />);
    for (const number of ['301', '302', '303', '304', '305']) await user.click(room(number));
    expect(screen.getByRole('status')).toHaveTextContent('ครบ 5 ห้องแล้ว');
    expect(room('306')).toBeDisabled();
    await user.click(room('306'));
    expect(room('306')).not.toBeChecked();
    await user.click(room('301'));
    expect(screen.getByRole('status')).toHaveTextContent('เลือกแล้ว 4 จาก 5 ห้อง');
    expect(room('306')).toBeEnabled();
  });

  it('shows only the room that was chosen before, until others are wanted', async () => {
    const user = userEvent.setup();
    render(<Picker selected={['302']} />);
    expect(boxes()).toHaveLength(1);
    expect(room('302')).toBeChecked();
    const more = screen.getByRole('button', { name: 'เลือกห้องอื่นเพิ่ม' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(boxes()).toHaveLength(7);
    await user.click(room('303'));
    await user.click(screen.getByRole('button', { name: 'แสดงเฉพาะห้องที่เลือก' }));
    expect(boxes()).toHaveLength(2);
  });

  it('keeps a room in sight that is unticked in the short list', async () => {
    const user = userEvent.setup();
    render(<Picker selected={['302', '303']} />);
    await user.click(room('302'));
    expect(room('302')).not.toBeChecked();
    expect(boxes()).toHaveLength(2);
  });

  it('names the rooms that cannot be visited any more', () => {
    render(<Picker gone={['501']} />);
    expect(screen.getByText(/ห้อง 501 นัดดูไม่ได้ในตอนนี้/)).toBeVisible();
  });

  it('reads out the error with the rooms', () => {
    render(<Picker selected={['302']} error="กรุณาเลือกห้อง 1–5 ห้อง" />);
    expect(room('303')).toBeInvalid();
    expect(room('303')).toHaveAccessibleDescription(/กรุณาเลือกห้อง 1–5 ห้อง/);
  });
});
