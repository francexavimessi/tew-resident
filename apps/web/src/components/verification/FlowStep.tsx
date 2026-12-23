import type { ReactNode } from 'react';

/** Above the first two steps of a booking or a viewing. The third is the result, and has a title. */
export const FlowStep = ({ number, children }: { number: 1 | 2; children: ReactNode }) => (
  <p className="mb-4 text-sm font-semibold text-primary">
    ขั้นที่ {number} จาก 3 · {children}
  </p>
);
