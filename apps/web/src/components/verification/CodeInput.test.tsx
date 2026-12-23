import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { CodeInput } from './CodeInput';

const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: /รหัส/ });

describe('CodeInput', () => {
  it.each([
    ['123 456', '123456'],
    ['123-456', '123456'],
    ['๑๒๓๔๕๖', '123456'],
    ['รหัส 123456 ค่ะ', '123456'],
    [' 12345678', '123456'],
  ])('keeps the six digits of a pasted "%s"', async (pasted, code) => {
    const user = userEvent.setup();
    render(<CodeInput />);
    await user.click(field());
    await user.paste(pasted);
    expect(field()).toHaveValue(code);
  });

  it('takes typed digits only', async () => {
    render(<CodeInput />);
    await userEvent.type(field(), '1a2 3b4567');
    expect(field()).toHaveValue('123456');
  });

  it('brings up the number keys and the code of a text message', () => {
    render(<CodeInput />);
    expect(field()).toHaveAttribute('inputmode', 'numeric');
    expect(field()).toHaveAttribute('autocomplete', 'one-time-code');
    // It would cut "123 456" short before the space is taken out.
    expect(field()).not.toHaveAttribute('maxlength');
  });

  it('reads its error out', () => {
    render(<CodeInput error="รหัสไม่ถูกต้อง ใส่ได้อีก 4 ครั้ง" />);
    expect(field()).toBeInvalid();
    expect(field()).toHaveAccessibleDescription(/อีก 4 ครั้ง/);
  });
});
