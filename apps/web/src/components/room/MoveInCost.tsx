import { formatBaht } from '@tew-resident/shared/money';

import type { PublicRoomDetail } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

export interface MoveInCostProps {
  cost: PublicRoomDetail['moveInCost'];
  className?: string;
}

/**
 * What a tenant pays on move-in day (AC-42): first month's rent, deposit and the dorm's move-in
 * fees, item by item, with the total the API computed (the browser never adds money up).
 */
export function MoveInCost({ cost, className }: MoveInCostProps) {
  return (
    <table className={cn('w-full text-sm', className)}>
      <caption className="mb-1.5 text-left font-heading text-base font-semibold text-ink">
        ค่าใช้จ่ายวันเข้าอยู่
      </caption>
      <tbody>
        {cost.items.map((item, index) => (
          <tr key={`${index}-${item.label}`}>
            <th
              scope="row"
              className="py-1 pr-3 text-left font-normal wrap-anywhere text-ink-muted"
            >
              {item.label}
            </th>
            <td className="py-1 text-right whitespace-nowrap text-ink">
              {formatBaht(item.amountSatang)}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="border-t border-line">
          <th scope="row" className="pt-2 pr-3 text-left font-semibold wrap-anywhere text-ink">
            รวม
          </th>
          <td className="pt-2 text-right font-heading text-lg font-bold whitespace-nowrap text-ink">
            {formatBaht(cost.totalSatang)}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
