'use client';

import { RouteError } from '@/components/states/RouteError';

export default function RoomsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="โหลดข้อมูลห้องไม่สำเร็จ" error={error} retry={retry} />;
}
