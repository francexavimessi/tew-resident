/**
 * The mailbox of the e2e stack (stack.ts): reads the emails the system really sent. Every test uses
 * addresses of its own, so nobody empties the mailbox.
 */
import { spawnSync } from 'node:child_process';

import { expect } from '@playwright/test';

import { BASE_URL, EXTERNAL_MAILPIT_URL, MAILPIT_CONTAINER, MAILPIT_URL } from './stack.ts';

export interface Mail {
  id: string;
  subject: string;
  text: string;
}

async function mailpit<T>(path: string): Promise<T> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/${path}`);
  if (!response.ok) throw new Error(`Mailpit answered ${response.status} to ${path}`);
  return (await response.json()) as T;
}

/** The emails to `address`, the newest first. */
export async function mailsTo(address: string): Promise<Mail[]> {
  const query = encodeURIComponent(`to:"${address}"`);
  const { messages } = await mailpit<{ messages: { ID: string; Subject: string }[] }>(
    `search?query=${query}`,
  );
  return Promise.all(
    messages.map(async ({ ID, Subject }) => {
      const { Text } = await mailpit<{ Text: string }>(`message/${ID}`);
      return { id: ID, subject: Subject, text: Text };
    }),
  );
}

/** Waits until `count` emails with this subject have come, and returns the newest. */
export async function waitForMail(
  address: string,
  { subject, count = 1 }: { subject: string | RegExp; count?: number },
): Promise<Mail> {
  const isWanted = (mail: Mail) =>
    typeof subject === 'string' ? mail.subject.includes(subject) : subject.test(mail.subject);
  let found: Mail[] = [];
  await expect
    .poll(
      async () => {
        found = (await mailsTo(address)).filter(isWanted);
        return found.length;
      },
      { message: `emails "${subject}" to ${address}`, timeout: 20_000 },
    )
    .toBeGreaterThanOrEqual(count);
  const [newest] = found;
  if (!newest) throw new Error('unreachable');
  return newest;
}

/** The link in an email to a page of the site, e.g. `linkIn(mail, '/set-password')`. */
export function linkIn(mail: Mail, page: `/${string}`): string {
  const links = mail.text.match(/https?:\/\/[^\s<>"]+/g) ?? [];
  const link = links.find((url) => url.startsWith(`${BASE_URL}${page}#`));
  if (!link) throw new Error(`no link to ${page} in "${mail.subject}"`);
  return link;
}

/** Removes the container start-mailpit.ts runs, if there is one. Never a Mailpit it did not start. */
export function removeMailpit(): void {
  if (EXTERNAL_MAILPIT_URL) return;
  spawnSync('docker', ['rm', '--force', '--volumes', MAILPIT_CONTAINER], { stdio: 'ignore' });
}
