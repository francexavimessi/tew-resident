import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MAIN_CONTENT_ID, SkipLink } from './SkipLink';

describe('SkipLink', () => {
  it('jumps to the main content and only shows on keyboard focus', () => {
    render(<SkipLink />);
    const link = screen.getByRole('link', { name: 'ข้ามไปยังเนื้อหาหลัก' });
    expect(link).toHaveAttribute('href', `#${MAIN_CONTENT_ID}`);
    expect(link).toHaveClass('sr-only', 'focus:not-sr-only');
  });
});
