import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import RoomNotFound from './not-found';

describe('room 404', () => {
  it('says in Thai that the room is not found and leads back to the rooms', () => {
    render(<RoomNotFound />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ไม่พบห้องนี้');
    expect(screen.getByRole('link', { name: 'ดูห้องว่างทั้งหมด' })).toHaveAttribute('href', '/rooms');
  });
});
