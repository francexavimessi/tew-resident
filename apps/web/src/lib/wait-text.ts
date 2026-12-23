/** "45 วินาที", "3 นาที", "1 ชั่วโมง 30 นาที": how long to wait, rounded up. */
export function waitText(seconds: number): string {
  if (Math.ceil(seconds) < 60) return `${Math.ceil(seconds)} วินาที`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} นาที`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} ชั่วโมง${rest === 0 ? '' : ` ${rest} นาที`}`;
}
