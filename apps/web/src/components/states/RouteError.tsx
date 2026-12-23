'use client';

import { RotateCw } from 'lucide-react';

import { Button } from '@/components/ui/button';

import { ErrorState } from './ErrorState';

export interface RouteErrorProps {
  title: string;
  /** From Next; its message may be technical, so it is never shown. */
  error: unknown;
  /** Next's error-boundary retry: fetches and renders the segment again. */
  retry: () => void;
}

/** Body of an error.tsx: a Thai alert with a retry button. */
export function RouteError({ title, retry }: RouteErrorProps) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8">
      <ErrorState
        title={title}
        description="อาจเป็นปัญหาชั่วคราว กรุณาลองใหม่อีกครั้ง"
        action={
          <Button type="button" variant="primary" onClick={() => retry()}>
            <RotateCw aria-hidden="true" />
            ลองใหม่
          </Button>
        }
      />
    </div>
  );
}
