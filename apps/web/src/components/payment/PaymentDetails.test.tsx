import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { CONTACT, makePayment } from '@/test/booker-fixtures';

import { PaymentDetails } from './PaymentDetails';

describe('PaymentDetails (AC-44)', () => {
  it('shows where to transfer to, and copies numbers without dashes', async () => {
    const user = userEvent.setup();
    render(<PaymentDetails info={makePayment()} contact={CONTACT} />);
    expect(screen.getByText('ธนาคารตัวอย่าง')).toBeVisible();
    expect(screen.getByText('หอพักตัวอย่างฟ้าใส')).toBeVisible();
    expect(screen.getByText('123-4-56789-0')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'คัดลอกเลขบัญชี' }));
    expect(await navigator.clipboard.readText()).toBe('1234567890');
    await user.click(screen.getByRole('button', { name: 'คัดลอกพร้อมเพย์' }));
    expect(await navigator.clipboard.readText()).toBe('0812345678');
    expect(screen.getByRole('img', { name: /QR/ })).toHaveAttribute(
      'src',
      expect.stringMatching(/^\/api\/files\//),
    );
  });

  it('leaves out what is not set', () => {
    render(
      <PaymentDetails
        info={makePayment({ accountNumber: null, qrUrl: null, bankName: null })}
        contact={CONTACT}
      />,
    );
    expect(screen.queryByRole('button', { name: 'คัดลอกเลขบัญชี' })).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'คัดลอกพร้อมเพย์' })).toBeVisible();
  });

  it.each([
    ['nothing is set', { configured: false as const }],
    ['it could not be loaded', null],
  ])('asks to contact the dorm when %s', (_, info) => {
    render(<PaymentDetails info={info} contact={CONTACT} />);
    expect(screen.getByText(/ติดต่อหอพัก/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
