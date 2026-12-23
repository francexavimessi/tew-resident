import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TipBox } from './TipBox';

describe('TipBox', () => {
  it('shows the tip in the tip colours with a decorative icon', () => {
    const { container } = render(<TipBox title="นัดดูห้องไม่ล็อกห้อง">ถ้าอยากล็อกห้อง ให้กดจอง</TipBox>);
    const box = container.firstElementChild;

    expect(screen.getByText('นัดดูห้องไม่ล็อกห้อง')).toBeVisible();
    expect(screen.getByText('ถ้าอยากล็อกห้อง ให้กดจอง')).toBeVisible();
    expect(box).toHaveClass('bg-tip-bg', 'text-tip-ink');
    expect(box?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('works without a title', () => {
    render(<TipBox>จองฟรี ยังไม่ต้องโอนเงิน</TipBox>);
    expect(screen.getByText('จองฟรี ยังไม่ต้องโอนเงิน')).toBeVisible();
  });
});
