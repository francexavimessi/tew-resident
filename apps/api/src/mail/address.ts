import { isPlainAddress } from '@tew-resident/shared/email';

export interface Mailbox {
  /** Display name, or empty. */
  name: string;
  address: string;
}

/** Reads `address`, `Name <address>` or `"Name" <address>`; null for anything else. */
export function parseMailbox(text: string): Mailbox | null {
  const [, quoted, plain, bracketed] =
    /^\s*(?:"([^"<>\p{Cc}]*)"|([^"<>\p{Cc}]*))\s*<([^<>\s]+)>\s*$/u.exec(text) ?? [];
  const mailbox = {
    name: (quoted ?? plain ?? '').trim(),
    address: bracketed ?? text.trim(),
  };
  return isPlainAddress(mailbox.address) ? mailbox : null;
}
