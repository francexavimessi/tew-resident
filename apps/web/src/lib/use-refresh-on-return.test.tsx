import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminDialog } from '@/components/admin/AdminDialog';
import { refresh } from '@/test/fake-navigation';

import { useRefreshOnReturn } from './use-refresh-on-return';

vi.mock('next/navigation', () => import('@/test/fake-navigation'));

function Page({ isActive, isOpen = false }: { isActive?: boolean; isOpen?: boolean }) {
  useRefreshOnReturn(isActive);
  return (
    <AdminDialog isOpen={isOpen} onClose={() => undefined}>
      <input aria-label="เหตุผล" />
    </AdminDialog>
  );
}
const comeBack = () => fireEvent(document, new Event('visibilitychange'));

beforeEach(() => refresh.mockReset());

describe('useRefreshOnReturn', () => {
  it('reads the page again, unless told not to', () => {
    const { rerender } = render(<Page />);
    comeBack();
    expect(refresh).toHaveBeenCalledOnce();
    rerender(<Page isActive={false} />);
    comeBack();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('waits while a dialog is open: a refresh that fails would take what is typed there', () => {
    const { rerender } = render(<Page isOpen />);
    comeBack();
    expect(refresh).not.toHaveBeenCalled();
    rerender(<Page />);
    comeBack();
    expect(refresh).toHaveBeenCalledOnce();
  });
});
