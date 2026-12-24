'use client';

import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';

/** useRefreshOnReturn for a page that is all rendered on the server. */
export function RefreshOnReturn() {
  useRefreshOnReturn();
  return null;
}
