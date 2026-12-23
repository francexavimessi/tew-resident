/**
 * Stands in for Caddy in the e2e stack (plan A6): `/api/*` and `/media/*` go to the API, every
 * other path to the web app, so the browser sees one origin as in production. Headers pass
 * through untouched (the API picks AVIF or WebP from `Accept`).
 *
 * Run with Node's type stripping: `node e2e/support/proxy.ts`. Ports come from the environment:
 * E2E_PROXY_PORT (listen), E2E_WEB_PORT, E2E_API_PORT.
 */
import http from 'node:http';

const HOST = '127.0.0.1';

function port(name: string): number {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a port number`);
  return value;
}

const listenPort = port('E2E_PROXY_PORT');
const webPort = port('E2E_WEB_PORT');
const apiPort = port('E2E_API_PORT');

function upstreamPort(url: string): number {
  return /^\/(api|media)(\/|$|\?)/.test(url) ? apiPort : webPort;
}

const server = http.createServer((request, response) => {
  const url = request.url ?? '/';
  const upstream = http.request(
    {
      host: HOST,
      port: upstreamPort(url),
      method: request.method,
      path: url,
      headers: { ...request.headers, 'x-forwarded-for': request.socket.remoteAddress ?? '' },
    },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    },
  );
  upstream.on('error', () => {
    if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain' });
    response.end('Bad Gateway');
  });
  request.pipe(upstream);
});

server.listen(listenPort, HOST, () => {
  console.log(`e2e proxy on http://${HOST}:${listenPort} (web :${webPort}, api :${apiPort})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
