import { formatBaht } from '@tew-resident/shared/money';
import { Droplets } from 'lucide-react';

import type { PublicRoomDetail } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

export interface UtilityRatesProps {
  rates: PublicRoomDetail['rates'];
  className?: string;
}

/** Water and electricity rates per unit (AC-42), satang kept when there are any. */
export function UtilityRates({ rates, className }: UtilityRatesProps) {
  return (
    <p className={cn('flex items-start gap-2 text-sm text-ink', className)}>
      <Droplets aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
      <span>
        ค่าน้ำ {formatBaht(rates.waterSatangPerUnit)}/หน่วย · ค่าไฟ{' '}
        {formatBaht(rates.electricSatangPerUnit)}/หน่วย
      </span>
    </p>
  );
}
