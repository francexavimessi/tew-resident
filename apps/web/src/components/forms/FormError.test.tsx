import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { CONTACT } from '@/test/booker-fixtures';

import { FormError } from './FormError';

const refusal = (message: string, retryAfter?: number, code = 'RATE_LIMITED') =>
  new ApiError(429, code, message, undefined, retryAfter);
const box = () => screen.getByRole('alert');

describe('FormError', () => {
  it.each([
    ['ทำรายการบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่', 'ทำรายการบ่อยเกินไป'],
    ['เพิ่งส่งรหัสไป กรุณารอสักครู่ก่อนขอรหัสใหม่', 'เพิ่งส่งรหัสไป'],
    ['ระบบไม่ว่าง กรุณาลองใหม่', 'ระบบไม่ว่าง'],
  ])('says once how long to wait: %s', (message, reason) => {
    render(<FormError error={refusal(message, 86_400)} isLogin />);
    expect(box().textContent).toBe(`${reason}ลองใหม่ได้ในอีกประมาณ 24 ชั่วโมง`);
  });

  it('keeps the message of the API when it does not say how long', () => {
    render(<FormError error={refusal('ทำรายการบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่')} />);
    expect(box()).toHaveTextContent('กรุณารอสักครู่แล้วลองใหม่');
  });

  it('says how to reach the dorm when the wait is long', () => {
    const error = (seconds: number) => refusal('ทำรายการบ่อยเกินไป', seconds);
    const { rerender } = render(<FormError error={error(86_400)} contact={CONTACT} />);
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
    expect(screen.getByRole('link', { name: /LINE/ })).toBeVisible();
    rerender(<FormError error={error(60)} contact={CONTACT} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('gives no contact that the dorm has not set', () => {
    render(
      <FormError
        error={refusal('ทำรายการบ่อยเกินไป', 86_400)}
        contact={{ phone: null, lineUrl: null, lineId: null }}
      />,
    );
    expect(box()).not.toHaveTextContent('ติดต่อหอพัก');
  });
});
