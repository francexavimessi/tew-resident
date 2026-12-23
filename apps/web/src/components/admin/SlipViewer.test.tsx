import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SlipViewer } from './SlipViewer';

const url = '/api/files/33333333-3333-4333-8333-333333333333';

describe('SlipViewer', () => {
  it('says when there is no slip', () => {
    render(<SlipViewer slip={null} fileName="slip-301" />);
    expect(screen.getByText('ยังไม่แนบสลิป')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows a picture straight from the API, never through the image optimizer', () => {
    render(<SlipViewer slip={{ url, isPdf: false }} fileName="slip-301" />);
    expect(screen.getByRole('img', { name: 'สลิปมัดจำ' })).toHaveAttribute('src', url);
    expect(screen.getByRole('link', { name: /เปิดสลิปเต็มจอ/ })).toHaveAttribute('href', url);
  });

  it('says so when the picture cannot be loaded', () => {
    render(<SlipViewer slip={{ url, isPdf: false }} fileName="slip-301" />);
    fireEvent.error(screen.getByRole('img'));
    expect(screen.getByText(/แสดงรูปสลิปไม่ได้/)).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('link', { name: /เปิดสลิปเต็มจอ/ })).toBeInTheDocument();
  });

  it('opens or saves a PDF', () => {
    render(<SlipViewer slip={{ url, isPdf: true }} fileName="slip-301" />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('link', { name: /เปิดสลิป \(PDF\)/ })).toHaveAttribute('href', url);
    expect(screen.getByRole('link', { name: 'บันทึกไฟล์' })).toHaveAttribute(
      'download',
      'slip-301.pdf',
    );
  });
});
