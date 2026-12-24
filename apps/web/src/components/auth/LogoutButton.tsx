'use client';

import { LogOut } from 'lucide-react';
import { type ComponentProps, useState } from 'react';
import { z } from 'zod';

import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { ApiError, isUnauthenticated } from '@/lib/api/error';
import { askBeforeLeaving } from '@/lib/leave-guard';
import { goTo } from '@/lib/navigate';
import { forgetSignIn } from '@/lib/session-hint';

const FAILED = 'ยังไม่ได้ออกจากระบบ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่';

async function logOut(): Promise<void> {
  try {
    await apiRequest('POST', '/api/auth/logout', { schema: z.null() });
  } catch (error) {
    // Without a session there is nothing left to end.
    if (!isUnauthenticated(error)) throw new ApiError(0, 'LOGOUT_FAILED', FAILED);
  }
  forgetSignIn();
  await goTo('/login');
}

/**
 * Ends the session on this device and opens the login page. A page with something unsaved asks
 * before that: afterwards it could not be saved any more.
 */
export function LogoutButton({
  onAsked,
  ...props
}: Pick<ComponentProps<typeof Button>, 'variant' | 'className'> & {
  /** The page asks first. What has the focus after this gets it back if the answer is to stay. */
  onAsked?: () => void;
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');

  function press() {
    if (state === 'busy') return;
    if (askBeforeLeaving(logOut)) {
      onAsked?.();
      return;
    }
    setState('busy');
    logOut().catch(() => setState('failed'));
  }

  return (
    <>
      <Button type="button" variant="secondary" {...props} onClick={press}>
        <LogOut aria-hidden="true" />
        {state === 'busy' ? 'กำลังออกจากระบบ…' : 'ออกจากระบบ'}
      </Button>
      {state === 'failed' ? (
        <p role="alert" className="mt-1 text-sm font-semibold text-ink">
          {FAILED}
        </p>
      ) : null}
    </>
  );
}
