'use client';

import { RouteError } from '@/components/states/RouteError';

export default function BookingsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="โหลดรายการของคุณไม่สำเร็จ" error={error} retry={retry} />;
}
