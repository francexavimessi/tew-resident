'use client';

import { LogOut } from 'lucide-react';
import { type ComponentProps, useState } from 'react';
import { z } from 'zod';

import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { isUnauthenticated } from '@/lib/api/error';
import { goTo } from '@/lib/navigate';
import { forgetSignIn } from '@/lib/session-hint';

/** Ends the session on this device and opens the login page. */
export function LogoutButton(props: Pick<ComponentProps<typeof Button>, 'variant' | 'className'>) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');

  async function logOut() {
    if (state === 'busy') return;
    setState('busy');
    try {
      await apiRequest('POST', '/api/auth/logout', { schema: z.null() });
    } catch (error) {
      // Without a session there is nothing left to end.
      if (!isUnauthenticated(error)) {
        setState('failed');
        return;
      }
    }
    forgetSignIn();
    await goTo('/login');
  }

  return (
    <>
      <Button type="button" variant="secondary" {...props} onClick={() => void logOut()}>
        <LogOut aria-hidden="true" />
        {state === 'busy' ? 'กำลังออกจากระบบ…' : 'ออกจากระบบ'}
      </Button>
      {state === 'failed' ? (
        <p role="alert" className="mt-1 text-sm font-semibold text-ink">
          ยังไม่ได้ออกจากระบบ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่
        </p>
      ) : null}
    </>
  );
}
