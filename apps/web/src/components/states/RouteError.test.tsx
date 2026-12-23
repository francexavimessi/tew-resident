import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { RouteError } from './RouteError';

describe('RouteError (error.tsx)', () => {
  it('shows a Thai alert and never the technical message', () => {
    render(
      <RouteError
        title="โหลดข้อมูลห้องไม่สำเร็จ"
        error={new Error('connect ECONNREFUSED 127.0.0.1:4000')}
        retry={vi.fn()}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('โหลดข้อมูลห้องไม่สำเร็จ');
    expect(alert).not.toHaveTextContent('ECONNREFUSED');
  });

  it('tries again when asked', async () => {
    const retry = vi.fn();
    render(<RouteError title="เกิดข้อผิดพลาด" error={new Error('x')} retry={retry} />);
    await userEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
