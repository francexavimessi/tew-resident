import { type AddressInfo, connect, createServer, type Socket } from 'node:net';

export interface PostgresRelay {
  /** The database URL, with the relay as its server. */
  url: string;
  /** Stops passing data on, in both directions, while every connection stays open. */
  goSilent(): void;
  /** Passes data on again, including what arrived in the meantime. */
  resume(): void;
  close(): Promise<void>;
}

/**
 * A TCP relay to the Postgres server of `databaseUrl` that can stop passing data on, as a lost
 * network does. `silentAfter` does so by itself once the client has sent this text (which still
 * reaches the server).
 */
export async function startPostgresRelay(
  databaseUrl: string,
  { silentAfter }: { silentAfter?: string } = {},
): Promise<PostgresRelay> {
  const target = new URL(databaseUrl);
  // Read before `target` is pointed at the relay, or it would connect to itself.
  const postgres = { host: target.hostname, port: Number(target.port || 5432) };
  const pairs: [Socket, Socket][] = [];
  let silent = false;

  const goSilent = () => {
    silent = true;
    for (const [client, server] of pairs) {
      client.unpipe();
      server.unpipe();
    }
  };
  const relay = createServer((client) => {
    const server = connect(postgres);
    pairs.push([client, server]);
    for (const socket of [client, server]) socket.on('error', () => undefined);
    if (silent) return;
    client.pipe(server);
    server.pipe(client);
    if (silentAfter !== undefined) {
      client.on('data', (chunk: Buffer) => {
        if (!silent && chunk.includes(silentAfter)) goSilent();
      });
    }
  });
  await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve));
  target.hostname = '127.0.0.1';
  target.port = String((relay.address() as AddressInfo).port);

  return {
    url: target.toString(),
    goSilent,
    resume: () => {
      silent = false;
      for (const [client, server] of pairs) {
        client.pipe(server);
        server.pipe(client);
      }
    },
    close: async () => {
      for (const socket of pairs.flat()) socket.destroy();
      await new Promise((resolve) => relay.close(resolve));
    },
  };
}
