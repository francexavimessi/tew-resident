import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { LoadingState } from './LoadingState';

describe('LoadingState', () => {
  it('announces loading politely, in Thai', () => {
    render(<LoadingState />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('กำลังโหลด');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  it('takes its own label and skeleton', () => {
    render(
      <LoadingState label="กำลังโหลดห้องว่าง">
        <div data-testid="grid-skeleton" />
      </LoadingState>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('กำลังโหลดห้องว่าง');
    expect(screen.getByTestId('grid-skeleton')).toBeInTheDocument();
  });
});

describe('EmptyState', () => {
  it('shows the message, an optional hint and an optional action', () => {
    render(
      <EmptyState
        title="ไม่มีห้องที่ตรงกับตัวกรอง"
        description="ลองเปลี่ยนประเภทหรือช่วงราคา"
        action={<a href="/rooms">ดูห้องทั้งหมด</a>}
      />,
    );
    expect(screen.getByText('ไม่มีห้องที่ตรงกับตัวกรอง')).toBeVisible();
    expect(screen.getByText('ลองเปลี่ยนประเภทหรือช่วงราคา')).toBeVisible();
    expect(screen.getByRole('link', { name: 'ดูห้องทั้งหมด' })).toHaveAttribute('href', '/rooms');
  });

  it('is not an alert', () => {
    render(<EmptyState title="ยังไม่มีห้องว่างในชั้นนี้" />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('ErrorState', () => {
  it('is an alert with a Thai message by default', () => {
    render(<ErrorState />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('เกิดข้อผิดพลาด');
    expect(alert).toHaveTextContent('กรุณาลองใหม่อีกครั้ง');
  });

  it('takes its own message and a retry action', () => {
    render(
      <ErrorState
        title="โหลดข้อมูลห้องไม่สำเร็จ"
        description="ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่"
        action={<button type="button">ลองใหม่</button>}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('โหลดข้อมูลห้องไม่สำเร็จ');
    expect(screen.getByRole('button', { name: 'ลองใหม่' })).toBeVisible();
  });
});
