// Liveness of the web process, for Docker healthchecks and uptime monitors.
// It does not call the API, so an API outage does not restart the web container.
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } });
}
