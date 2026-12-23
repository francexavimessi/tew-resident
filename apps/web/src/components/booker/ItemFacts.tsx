import type { ReactNode } from 'react';

export type Fact = readonly [label: string, value: ReactNode];

export function ItemFacts({ facts }: { facts: readonly Fact[] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {facts.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-ink-muted">{label}</dt>
          <dd className="text-right break-words text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Name, phone and email as the API masks them: a manage link can be passed on (R15). */
export const contactFact = (contact: { name: string; phone: string; email: string }): Fact => [
  'ผู้ติดต่อ',
  <>
    {contact.name}
    <br />
    {contact.phone}
    <br />
    {contact.email}
  </>,
];

const BY = { BOOKER: 'คุณยกเลิกเอง', ADMIN: 'หอพักยกเลิก', SYSTEM: 'ระบบยกเลิกอัตโนมัติ' } as const;

/** Who ended it, and the reason the dorm gave. */
export function EndNote({
  cancelledBy,
  reason,
}: {
  cancelledBy: keyof typeof BY | null;
  reason: string | null;
}) {
  if (!cancelledBy && !reason) return null;
  return (
    <div className="rounded-xl bg-ground px-3 py-2 text-sm text-ink">
      {cancelledBy ? <p>{BY[cancelledBy]}</p> : null}
      {reason ? <p className="break-words">เหตุผลจากหอพัก: {reason}</p> : null}
    </div>
  );
}
