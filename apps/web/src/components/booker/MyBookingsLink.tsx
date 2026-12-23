import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';

export const MyBookingsLink = ({ children = 'ดูการจองของฉัน' }: { children?: string }) => (
  <Link href="/my/bookings" className={buttonVariants()}>
    {children}
  </Link>
);
