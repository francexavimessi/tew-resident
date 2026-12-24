import { useSyncExternalStore } from 'react';

function everySecond(tick: () => void): () => void {
  const timer = setInterval(tick, 1000);
  return () => clearInterval(timer);
}

/**
 * Whole seconds until `deadline` (milliseconds, by the clock of this device), counted down to 0.
 * It reads the clock each time, so a phone that slept shows the right number when it wakes, and a
 * new deadline counts from now.
 */
export function useSecondsLeft(deadline: number): number {
  const secondsLeft = () => Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return useSyncExternalStore(everySecond, secondsLeft, secondsLeft);
}
