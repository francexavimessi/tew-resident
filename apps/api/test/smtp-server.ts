import { type AddressInfo, createServer, type Socket } from 'node:net';

export interface SmtpServer {
  url: string;
  /** Messages accepted after DATA, as sent on the wire. */
  readonly received: string[];
  /** Every command line, for example `RCPT TO:<a@example.test>`. */
  readonly commands: string[];
  close(): Promise<void>;
}

/**
 * A minimal SMTP server in this process. `replies` overrides the answer to a command (`RCPT`,
 * `MAIL`, `END` for the end of the message); `null` never answers.
 */
export async function startSmtpServer(
  replies: Record<string, string | null> = {},
): Promise<SmtpServer> {
  const received: string[] = [];
  const commands: string[] = [];
  const sockets = new Set<Socket>();
  const defaults: Record<string, string> = {
    EHLO: '250 test',
    STARTTLS: '502 not available',
    DATA: '354 go ahead',
    QUIT: '221 bye',
  };

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    let buffer = '';
    let inData = false;
    const answer = (command: string) => {
      const reply = command in replies ? replies[command] : (defaults[command] ?? '250 ok');
      if (reply) socket.write(`${reply}\r\n`);
      return reply;
    };
    socket.write('220 test ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const end = buffer.indexOf(inData ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const part = buffer.slice(0, end);
        buffer = buffer.slice(end + (inData ? 5 : 2));
        if (inData) {
          inData = false;
          if (answer('END')?.startsWith('2')) received.push(part);
        } else {
          commands.push(part);
          const command = part.split(/[ :]/, 1)[0]?.toUpperCase() ?? '';
          inData = answer(command)?.startsWith('354') ?? false;
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    commands,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
