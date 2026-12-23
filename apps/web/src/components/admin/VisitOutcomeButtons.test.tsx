import { VISIT_STATUSES } from '@tew-resident/shared/schemas/booker';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { VisitOutcomeButtons } from './VisitOutcomeButtons';

const names = () => screen.queryAllByRole('button').map((button) => button.textContent);

it.each(VISIT_STATUSES)('%s: nothing to record before the slot starts', (status) => {
  render(<VisitOutcomeButtons visit={{ status, hasStarted: false }} onChoose={vi.fn()} />);
  expect(names()).toEqual([]);
});

it.each(VISIT_STATUSES)('%s: after the start only while there is no result', (status) => {
  render(<VisitOutcomeButtons visit={{ status, hasStarted: true }} onChoose={vi.fn()} />);
  const isOpen = status === 'REQUESTED' || status === 'CONFIRMED';
  expect(names()).toEqual(isOpen ? ['มาแล้ว', 'ไม่มา'] : []);
});

it('tells which one', async () => {
  const onChoose = vi.fn();
  render(
    <VisitOutcomeButtons visit={{ status: 'CONFIRMED', hasStarted: true }} onChoose={onChoose} />,
  );
  await userEvent.click(screen.getByRole('button', { name: 'มาแล้ว' }));
  await userEvent.click(screen.getByRole('button', { name: 'ไม่มา' }));
  expect(onChoose.mock.calls).toEqual([['ATTENDED'], ['NO_SHOW']]);
});
