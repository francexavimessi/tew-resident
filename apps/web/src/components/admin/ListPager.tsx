import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';

export interface ListPagerProps {
  list: { page: number; pageSize: number; total: number };
  hrefOf: (page: number) => string;
}

/** The ways to the other pages of a list with the newest first. Nothing when there is only one. */
export function ListPager({ list: { page, pageSize, total }, hrefOf }: ListPagerProps) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  if (lastPage === 1) return null;
  const link = (to: number, label: string) => (
    <Link href={hrefOf(to)} prefetch={false} className={buttonVariants({ variant: 'secondary' })}>
      {label}
    </Link>
  );
  return (
    <nav aria-label="หน้าของรายการ" className="mt-4 flex items-center justify-between gap-2">
      {page > 1 ? link(page - 1, 'ใหม่กว่า') : <span />}
      <span className="text-sm text-ink-muted">
        หน้า {page} จาก {lastPage}
      </span>
      {page < lastPage ? link(page + 1, 'เก่ากว่า') : <span />}
    </nav>
  );
}
