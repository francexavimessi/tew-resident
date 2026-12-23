import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';

export interface ListPagerProps {
  list: { page: number; pageSize: number; total: number };
  hrefOf: (page: number) => string;
  /** Of the links to the page before and after; for a list that is not by time. */
  labels?: readonly [string, string];
}

/** The ways to the other pages of a list, as a rule the newest first. Nothing when there is only one. */
export function ListPager({
  list: { page, pageSize, total },
  hrefOf,
  labels: [before, after] = ['ใหม่กว่า', 'เก่ากว่า'],
}: ListPagerProps) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  if (lastPage === 1) return null;
  const link = (to: number, label: string) => (
    <Link href={hrefOf(to)} prefetch={false} className={buttonVariants({ variant: 'secondary' })}>
      {label}
    </Link>
  );
  return (
    <nav aria-label="หน้าของรายการ" className="mt-4 flex items-center justify-between gap-2">
      {page > 1 ? link(page - 1, before) : <span />}
      <span className="text-sm text-ink-muted">
        หน้า {page} จาก {lastPage}
      </span>
      {page < lastPage ? link(page + 1, after) : <span />}
    </nav>
  );
}
