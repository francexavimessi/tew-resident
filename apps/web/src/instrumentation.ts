/** Next calls this once, before the server takes requests. */
export async function register(): Promise<void> {
  // Imported here only: the build also makes this file for the Edge runtime, without process.exit.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    (await import('@/lib/check-settings')).checkSettings();
  }
}
