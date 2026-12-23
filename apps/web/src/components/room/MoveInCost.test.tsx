import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeRoomDetail } from '@/test/room-detail-fixtures';

import { MoveInCost } from './MoveInCost';

describe('MoveInCost', () => {
  it('lists every move-in item and the total from the API, in whole baht', () => {
    render(<MoveInCost cost={makeRoomDetail().moveInCost} />);
    const table = screen.getByRole('table', { name: 'ค่าใช้จ่ายวันเข้าอยู่' });
    const rows = within(table)
      .getAllByRole('row')
      .map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ['ค่าเช่าเดือนแรก', '4,500 บาท'],
      ['เงินประกัน', '9,000 บาท'],
      ['ค่าทำความสะอาดก่อนเข้าอยู่', '500 บาท'],
      ['รวม', '14,000 บาท'],
    ]);
    // Each label heads its row, so a screen reader reads "เงินประกัน, 9,000 บาท".
    expect(within(table).getAllByRole('rowheader')).toHaveLength(4);
  });

  it("shows the API's total as sent, not a sum made in the browser", () => {
    render(
      <MoveInCost
        cost={{
          items: [
            { label: 'ค่าเช่าเดือนแรก', amountSatang: 300_000 },
            { label: 'เงินประกัน', amountSatang: 600_000 },
          ],
          totalSatang: 950_000,
        }}
      />,
    );
    expect(screen.getByRole('rowheader', { name: 'รวม' }).closest('tr')).toHaveTextContent(
      '9,500 บาท',
    );
  });
});
