'use client';

import { unreadCountSchema } from '@tew-resident/shared/schemas/notifications';
import { useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { type ApiError, toApiError } from '@/lib/api/error';

import { useUnreadCount } from './unread-count';

/** Marks every notification read. Doing it twice changes nothing. */
export function MarkAllReadButton({ onDone }: { onDone: () => void }) {
  const { change } = useUnreadCount();
  const [error, setError] = useState<ApiError | null>(null);

  async function markAll() {
    setError(null);
    try {
      await change(() =>
        apiRequest('POST', '/api/admin/notifications/read-all', { schema: unreadCountSchema }),
      );
      onDone();
    } catch (failure) {
      setError(toApiError(failure));
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="ghost" size="sm" onClick={() => void markAll()}>
        อ่านทั้งหมดแล้ว
      </Button>
      <FormError error={error} />
    </div>
  );
}
