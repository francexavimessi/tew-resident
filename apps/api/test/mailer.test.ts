import { afterEach, describe, expect, it } from 'vitest';

import { createLogger } from '../src/log';
import { createMailer, MailError, type MailMessage } from '../src/mail/mailer';
import { type SmtpServer, startSmtpServer } from './smtp-server';

const FROM = 'หอทดสอบ <no-reply@dorm.example.test>';
const TO = 'pii-sentinel@example.test';
const MESSAGE: MailMessage = {
  to: TO,
  subject: 'รหัสยืนยัน 123456 – หอทดสอบ',
  text: 'สวัสดี',
  html: '<p>สวัสดี</p>',
};

let server: SmtpServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function start(replies?: Parameters<typeof startSmtpServer>[0]) {
  server = await startSmtpServer(replies);
  const mailer = createMailer({ SMTP_URL: server.url, MAIL_FROM: FROM });
  if (!mailer) throw new Error('expected a mailer');
  return { server, mailer };
}

async function failureOf(action: Promise<unknown>): Promise<MailError> {
  const error = await action.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(MailError);
  return error as MailError;
}

/** Decodes the encoded words of a header: "=?UTF-8?B?...?=" (split over lines when long). */
function decodeSubject(message: string): string {
  const header = /^Subject: ((?:.*)(?:\r\n[ \t].*)*)/m.exec(message)?.[1] ?? '';
  return header
    .replace(/\r\n(?=[ \t])/g, '')
    .replace(/\?=[ \t]+=\?/g, '?==?')
    .replace(/=\?UTF-8\?([BQ])\?(.*?)\?=/gi, (_, kind, data) =>
      String(kind).toUpperCase() === 'B'
        ? Buffer.from(String(data), 'base64').toString('utf8')
        : decodeURIComponent(String(data).replaceAll('_', ' ').replaceAll('=', '%')),
    );
}

describe('SMTP mailer', () => {
  it('is null without SMTP_URL', () => {
    expect(createMailer({})).toBeNull();
  });

  it('sends text and HTML with From, Date and Message-ID', async () => {
    const { server: smtp, mailer } = await start();
    await mailer.send(MESSAGE);

    const [message = ''] = smtp.received;
    expect(message).toMatch(/^From: .*<no-reply@dorm\.example\.test>/m);
    expect(message).toMatch(/^To: pii-sentinel@example\.test/m);
    expect(message).toMatch(/^Date: /m);
    expect(message).toMatch(/^Message-ID: <.+@dorm\.example\.test>/im);
    expect(message).toMatch(/^Auto-Submitted: auto-generated/m);
    expect(message).toContain('text/plain; charset=utf-8');
    expect(message).toContain('text/html; charset=utf-8');
    expect(decodeSubject(message)).toBe(MESSAGE.subject);
  });

  it('keeps line breaks in a subject from adding headers', async () => {
    const { server: smtp, mailer } = await start();
    await mailer.send({ ...MESSAGE, subject: 'Hello\r\nBcc: victim@example.test\r\n\r\nbody' });

    expect(smtp.received[0]).not.toMatch(/^Bcc:/im);
    expect(smtp.received[0]).toMatch(/^Subject: Hello Bcc: victim@example\.test body/m);
    expect(smtp.commands.filter((line) => line.startsWith('RCPT'))).toEqual([`RCPT TO:<${TO}>`]);
  });

  it.each([
    'a@example.test, b@example.test',
    'a@example.test\r\nRCPT TO:<b@example.test>',
    'Name <a@example.test>',
    'a@example.test (comment)',
    '"a b"@example.test',
    'no-at-sign',
    '',
  ])('refuses the recipient %j without connecting', async (to) => {
    const { server: smtp, mailer } = await start();
    const error = await failureOf(mailer.send({ ...MESSAGE, to }));
    expect(error.maybeSent).toBe(false);
    expect(smtp.commands).toEqual([]);
  });

  it('reports a refusal without the recipient, which servers repeat', async () => {
    const { mailer } = await start({ RCPT: `550 5.1.1 <${TO}>: mailbox unavailable` });
    const error = await failureOf(mailer.send(MESSAGE));

    expect(error.message).toBe('SMTP EENVELOPE 550 (RCPT TO)');
    expect(error.maybeSent).toBe(false);
    const lines: string[] = [];
    const log = createLogger({
      level: 'info',
      destination: { write: (line: string) => void lines.push(line) },
    });
    log.error({ err: error });
    expect(lines.join('')).not.toContain(TO);
    expect(`${error.stack} ${JSON.stringify(error)} ${String(error.cause)}`).not.toContain(TO);
  });

  it('knows that a server which never confirmed may still have the message', async () => {
    const { mailer } = await start({ END: null });
    const error = await failureOf(mailer.send(MESSAGE, { timeoutMs: 300 }));
    expect(error.maybeSent).toBe(true);
  });

  it('gives up on a silent server in time', async () => {
    const { mailer } = await start({ EHLO: null });
    const startedAt = Date.now();
    await failureOf(mailer.send(MESSAGE, { timeoutMs: 300 }));
    expect(Date.now() - startedAt).toBeLessThan(3000);
  });

  it('knows that nothing was sent when nobody listens, and keeps the password out', async () => {
    const mailer = createMailer({
      SMTP_URL: 'smtp://user:sentinel-smtp-password@127.0.0.1:1',
      MAIL_FROM: FROM,
    });
    const error = await failureOf(mailer?.send(MESSAGE) ?? Promise.resolve());
    expect(error.maybeSent).toBe(false);
    expect(`${error.message} ${error.stack}`).not.toContain('sentinel-smtp-password');
  });

  it('never sends a password over a connection without TLS', async () => {
    const smtp = (server = await startSmtpServer({ EHLO: '250-test\r\n250 AUTH PLAIN LOGIN' }));
    const url = smtp.url.replace('smtp://', 'smtp://user:sentinel-smtp-password@');
    const mailer = createMailer({ SMTP_URL: url, MAIL_FROM: FROM });
    const error = await failureOf(mailer?.send(MESSAGE) ?? Promise.resolve());
    expect(error.maybeSent).toBe(false);
    expect(smtp.commands.join('\n')).not.toMatch(/AUTH/);
  });
});
