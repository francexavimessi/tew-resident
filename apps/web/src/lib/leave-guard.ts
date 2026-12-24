/**
 * Lets a page that has something unsaved ask before a button, anywhere around it, ends what the
 * page needs: logging out, for one. Links and Back are caught by LeaveGuard itself.
 */
type Leave = () => Promise<unknown>;
let guard: ((leave: Leave) => void) | null = null;

/**
 * True when the page asks first. It calls `leave` if the answer is yes, and shows what that throws.
 * False: there is nothing to ask.
 */
export function askBeforeLeaving(leave: Leave): boolean {
  guard?.(leave);
  return guard !== null;
}

/** Returns what ends the guard. */
export function guardLeaving(next: (leave: Leave) => void): () => void {
  guard = next;
  return () => {
    if (guard === next) guard = null;
  };
}
