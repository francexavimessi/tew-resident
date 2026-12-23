'use client';

import { formatThaiDateTime } from '@tew-resident/shared/dates';
import { useEffect, useEffectEvent, useState } from 'react';

import { serverOffset } from '@/lib/server-clock';

export interface HoldCountdownProps {
  /** `holdExpiresAt` of the booking. */
  expiresAt: string;
  /** The time on the server when it made this page, in milliseconds. */
  serverNow: number;
  /** Read the booking again: at zero, and every 10 seconds until it is not PENDING any more. */
  onExpired: () => void;
}

const HOUR = 3600;
const ASK_AGAIN_SECONDS = 10;
/** Read out as the time goes below these, and not every second. */
const SPOKEN: readonly (readonly [seconds: number, text: string])[] = [
  [600, 'เหลือเวลากันห้องไม่ถึง 10 นาที'],
  [HOUR, 'เหลือเวลากันห้องไม่ถึง 1 ชั่วโมง'],
];

function leftText(seconds: number): string {
  const hours = Math.floor(seconds / HOUR);
  const minutes = Math.floor((seconds % HOUR) / 60);
  if (hours > 0) return `${hours} ชั่วโมง ${minutes} นาที`;
  return `${minutes} นาที ${seconds % 60} วินาที`;
}

/** Until when the room is held for a PENDING booking, by the clock of the server. */
export function HoldCountdown({ expiresAt, serverNow, onExpired }: HoldCountdownProps) {
  const end = Date.parse(expiresAt);
  // The server's own time first, so that its HTML and the first render here are the same.
  const [now, setNow] = useState(serverNow);
  const expired = useEffectEvent(onExpired);

  useEffect(() => {
    const offset = serverOffset(serverNow);
    let nextAsk = end + 1000;
    const tick = () => {
      const time = Date.now() + offset;
      setNow(time);
      if (time >= nextAsk) {
        nextAsk = time + ASK_AGAIN_SECONDS * 1000;
        expired();
      }
    };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [end, serverNow]);

  const left = Math.max(0, Math.ceil((end - now) / 1000));
  const startedWith = (end - serverNow) / 1000;
  const spoken = SPOKEN.find(([seconds]) => left <= seconds && startedWith > seconds)?.[1];

  return (
    <div className="text-sm text-status-reserved-ink">
      {left > 0 ? (
        <>
          <p>
            กันห้องไว้ให้ถึง <span className="font-semibold">{formatThaiDateTime(end)}</span>
          </p>
          <p className="tabular-nums">เหลือเวลาอีก {leftText(left)}</p>
        </>
      ) : (
        <p className="font-semibold">หมดเวลากันห้องแล้ว กำลังตรวจสอบสถานะล่าสุด…</p>
      )}
      <p role="status" className="sr-only">
        {left > 0 ? spoken : null}
      </p>
    </div>
  );
}
