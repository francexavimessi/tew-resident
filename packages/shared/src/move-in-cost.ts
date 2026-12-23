/**
 * What a tenant pays on move-in day (plan A3, AC-42): first month's rent + deposit + every
 * `move_in_fees` row that applies to the room's type or to all types, in their order. Integer
 * satang throughout; the web formats it with formatBaht.
 */

export const MOVE_IN_LABELS = {
  firstMonthRent: 'ค่าเช่าเดือนแรก',
  deposit: 'เงินประกัน',
} as const;

export interface MoveInFee {
  label: string;
  amountSatang: number;
  /** null: the fee applies to every room type. */
  roomTypeId: string | null;
}

export interface MoveInCostInput {
  rentSatang: number;
  depositSatang: number;
  roomTypeId: string;
  /** Fees in display order; the ones for other room types are skipped. */
  fees: readonly MoveInFee[];
}

export interface MoveInCostItem {
  label: string;
  amountSatang: number;
}

export interface MoveInCost {
  items: MoveInCostItem[];
  totalSatang: number;
}

function checkSatang(amount: number, what: string): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(`${what} must be a whole, non-negative number of satang`);
  }
}

/** The move-in breakdown and its total. Throws RangeError for an amount that is not whole satang. */
export function computeMoveInCost({
  rentSatang,
  depositSatang,
  roomTypeId,
  fees,
}: MoveInCostInput): MoveInCost {
  const items: MoveInCostItem[] = [
    { label: MOVE_IN_LABELS.firstMonthRent, amountSatang: rentSatang },
    { label: MOVE_IN_LABELS.deposit, amountSatang: depositSatang },
    ...fees
      .filter((fee) => fee.roomTypeId === null || fee.roomTypeId === roomTypeId)
      .map(({ label, amountSatang }) => ({ label, amountSatang })),
  ];

  let totalSatang = 0;
  for (const item of items) {
    checkSatang(item.amountSatang, item.label);
    totalSatang += item.amountSatang;
  }
  checkSatang(totalSatang, 'the move-in total');
  return { items, totalSatang };
}
