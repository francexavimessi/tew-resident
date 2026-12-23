'use client';

import { RouteError } from '@/components/states/RouteError';

export default function PublicError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="โหลดหน้านี้ไม่สำเร็จ" error={error} retry={retry} />;
}
