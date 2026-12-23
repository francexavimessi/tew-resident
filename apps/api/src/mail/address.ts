export interface Mailbox {
  /** Display name, or empty. */
  name: string;
  address: string;
}

/** The address syntax browsers accept in `<input type="email">`: no quotes, comments or lists. */
const ADDRESS =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const MAX_ADDRESS_LENGTH = 254;

/** True for exactly one plain address: nothing in it can name a second recipient or add a header. */
export function isPlainAddress(text: string): boolean {
  return text.length <= MAX_ADDRESS_LENGTH && ADDRESS.test(text);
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
