import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ResidentLanding } from './ResidentLanding';

const props = {
  fullName: 'สมหญิง ใจดี',
  roomNumber: '301',
  phone: '020000000',
  lineUrl: 'https://line.me/R/ti/p/%40dorm',
  lineId: '@dorm',
};

describe('ResidentLanding', () => {
  it('greets the resident by name and shows their room', () => {
    render(<ResidentLanding {...props} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('สวัสดี คุณสมหญิง ใจดี');
    expect(screen.getByText('ห้อง 301')).toBeVisible();
  });

  it('says what comes later, and links the account but nothing that does not exist', () => {
    render(<ResidentLanding {...props} />);
    expect(screen.getByText(/บิล แจ้งซ่อม ประกาศ/)).toHaveTextContent('เร็ว ๆ นี้');
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/my/account',
      'tel:020000000',
      props.lineUrl,
    ]);
  });

  it('hides LINE when the dorm has not set it', () => {
    render(<ResidentLanding {...props} lineUrl={null} lineId={null} />);
    expect(screen.queryByRole('link', { name: /LINE/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
  });

  it('has no contact section when neither is set', () => {
    render(<ResidentLanding {...props} phone={null} lineUrl={null} lineId={null} />);
    expect(screen.queryByRole('heading', { name: 'ติดต่อหอพัก' })).toBeNull();
  });
});
