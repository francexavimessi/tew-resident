import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Button, buttonVariants } from './button';

describe('Button', () => {
  it('is a primary-blue button with a 44px tap target by default', () => {
    render(<Button>ค้นหา</Button>);
    const button = screen.getByRole('button', { name: 'ค้นหา' });
    expect(button).toHaveClass('bg-primary', 'text-white', 'h-11');
  });

  it('keeps the orange CTA colour for booking', () => {
    render(<Button variant="cta">จองห้องนี้</Button>);
    expect(screen.getByRole('button', { name: 'จองห้องนี้' })).toHaveClass('bg-cta', 'text-white');
  });

  it('has an outlined secondary style for actions next to the CTA', () => {
    render(<Button variant="secondary">นัดดูห้อง</Button>);
    expect(screen.getByRole('button', { name: 'นัดดูห้อง' })).toHaveClass(
      'border-primary',
      'text-primary',
    );
  });

  it('lets a link look like a button', () => {
    render(
      <a href="/rooms" className={buttonVariants({ variant: 'cta' })}>
        ดูห้องว่าง
      </a>,
    );
    expect(screen.getByRole('link', { name: 'ดูห้องว่าง' })).toHaveClass('bg-cta');
  });

  it('merges extra classes over the variant', () => {
    render(<Button className="w-full">ส่ง</Button>);
    expect(screen.getByRole('button', { name: 'ส่ง' })).toHaveClass('w-full');
  });
});
