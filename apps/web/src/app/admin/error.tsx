'use client';

import { RouteError } from '@/components/states/RouteError';

/** A page of the back office that cannot be loaded. The menu around it still works. */
export default function AdminError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="โหลดข้อมูลไม่สำเร็จ" error={error} retry={retry} />;
}
