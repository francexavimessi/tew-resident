import type { Database } from '../../db/client';
import type { Mailer } from '../../mail/mailer';
import { createEmailAdminChannel } from './email-admin';
import { createEmailBookerChannel } from './email-booker';
import { createEmailUserChannel } from './email-user';
import { createEmailVerificationChannel } from './email-verification';
import { createInAppChannel } from './in-app';
import type { Channel } from './types';

export interface ChannelsOptions {
  db: Database;
  /** Null when SMTP_URL is not set: the email channels then record SKIPPED. */
  mailer: Mailer | null;
  /** PUBLIC_SITE_URL. */
  siteUrl: string;
  /** AUTH_HMAC_KEY. */
  hmacKey: string;
  /** Names from DISABLED_CHANNELS. */
  disabled?: readonly string[];
  /** Channels besides the built-in ones. */
  extra?: readonly Channel[];
}

/** Every channel in use. A new one, such as `line-messaging`, is a new file and a line here. */
export function createChannels(options: ChannelsOptions): Channel[] {
  const channels = [
    createInAppChannel(options),
    createEmailAdminChannel(options),
    createEmailBookerChannel(options),
    createEmailUserChannel(options),
    createEmailVerificationChannel(options),
    ...(options.extra ?? []),
  ];
  const names = channels.map(({ name }) => name);
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  if (duplicate) throw new Error(`two channels are named ${duplicate}`);
  return channels.filter(({ name }) => !options.disabled?.includes(name));
}
