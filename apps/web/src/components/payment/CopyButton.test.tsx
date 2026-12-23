import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CopyButton } from './CopyButton';

function clipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  vi.stubGlobal('navigator', { ...navigator, clipboard: writeText && { writeText } });
}
const press = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'คัดลอกเลขบัญชี' }));
    await Promise.resolve();
  });
};

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'execCommand');
});

describe('CopyButton', () => {
  it('copies the exact value and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    clipboard(writeText);
    render(<CopyButton value="1234567890" what="เลขบัญชี" />);
    await press();
    expect(writeText).toHaveBeenCalledWith('1234567890');
    expect(screen.getByRole('status')).toHaveTextContent('คัดลอกแล้ว');
  });

  it.each([
    ['is missing', undefined],
    ['is refused', () => Promise.reject(new Error('denied'))],
  ])('uses the older way when the clipboard %s, as in some apps', async (_, writeText) => {
    clipboard(writeText);
    let copied = '';
    document.execCommand = vi.fn(() => {
      copied = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });
    render(<CopyButton value="1234567890" what="เลขบัญชี" />);
    screen.getByRole('button').focus();
    await press();
    expect(copied).toBe('1234567890');
    expect(screen.getByRole('status')).toHaveTextContent('คัดลอกแล้ว');
    expect(document.querySelector('textarea')).toBeNull();
    expect(screen.getByRole('button')).toHaveFocus();
  });

  it('says how to copy by hand when nothing works', async () => {
    clipboard(undefined);
    render(<CopyButton value="1234567890" what="เลขบัญชี" />);
    await press();
    expect(screen.getByRole('status')).toHaveTextContent('กดค้างที่ตัวเลข');
  });
});
