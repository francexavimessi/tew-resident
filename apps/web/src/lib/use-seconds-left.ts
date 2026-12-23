import { useEffect, useState } from 'react';

/**
 * Whole seconds until `deadline` (milliseconds, by the clock of this device), counted down to 0.
 * It reads the clock each time, so a phone that slept shows the right number when it wakes.
 */
export function useSecondsLeft(deadline: number): number {
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  const isRunning = left > 0;
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isRunning, deadline]);
  return left;
}
