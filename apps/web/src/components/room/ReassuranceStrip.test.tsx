import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ReassuranceStrip } from './ReassuranceStrip';

const LINE = 'https://line.me/R/ti/p/%40example-dorm';

function items() {
  return within(screen.getByRole('list', { name: 'จองกับเรา' }))
    .getAllByRole('listitem')
    .map((li) => li.textContent);
}

describe('ReassuranceStrip', () => {
  it('says the three booking promises word for word', () => {
    render(<ReassuranceStrip lineUrl={LINE} />);
    expect(items()).toEqual([
      'จองฟรี ยังไม่ต้องโอนเงิน',
      'ยกเลิกได้ก่อนแอดมินยืนยัน',
      'นัดดูห้องจริงได้ ทักมาทาง LINE',
    ]);
  });

  it("links “ทักมาทาง LINE” to the dorm's LINE in a new tab", () => {
    render(<ReassuranceStrip lineUrl={LINE} />);
    const link = screen.getByRole('link', { name: /ทักมาทาง LINE/ });
    expect(link).toHaveAttribute('href', LINE);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('hides the LINE promise when the dorm has no LINE', () => {
    render(<ReassuranceStrip lineUrl={null} />);
    expect(items()).toEqual(['จองฟรี ยังไม่ต้องโอนเงิน', 'ยกเลิกได้ก่อนแอดมินยืนยัน']);
  });

  it('hides “จองฟรี” once a deposit slip is required (G20, AC-52)', () => {
    render(<ReassuranceStrip lineUrl={LINE} requireDepositSlip />);
    expect(items()).toEqual(['ยกเลิกได้ก่อนแอดมินยืนยัน', 'นัดดูห้องจริงได้ ทักมาทาง LINE']);
  });
});
