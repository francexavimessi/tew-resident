'use client';

import { RouteError } from '@/components/states/RouteError';

/** Any page whose layout cannot be made, for example because the API is down. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="py-16">
      <RouteError title="เปิดหน้านี้ไม่สำเร็จ" error={error} retry={retry} />
    </main>
  );
}
