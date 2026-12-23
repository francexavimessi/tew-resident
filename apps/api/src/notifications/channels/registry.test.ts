import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import { channelsFor } from '../../modules/notifications/events';
import { createChannels } from './registry';
import type { Channel } from './types';

const options = {
  db: {} as Database,
  mailer: null,
  siteUrl: 'https://dorm.example.test',
  hmacKey: 'unit-test-key-0123456789-0123456789',
};

const names = (channels: readonly Channel[]) => channels.map(({ name }) => name).sort();

function fakeLine() {
  const deliver = vi.fn<Channel['deliver']>(() => Promise.resolve({ status: 'SENT' as const }));
  return { name: 'line-messaging', audience: 'ADMIN', deliver } satisfies Channel;
}

describe('channel registry', () => {
  it('sends each event to the channels of its audiences', () => {
    const channels = createChannels(options);
    expect(names(channelsFor('BOOKING_CREATED', channels))).toEqual([
      'email-admin',
      'email-booker',
      'in-app',
    ]);
    expect(names(channelsFor('BOOKING_APPROVED', channels))).toEqual(['email-booker']);
    expect(names(channelsFor('EMAIL_VERIFICATION_REQUESTED', channels))).toEqual([
      'email-verification',
    ]);
    expect(names(channelsFor('PASSWORD_RESET_REQUESTED', channels))).toEqual(['email-user']);
    expect(names(channelsFor('MAIL_CAP_REACHED', channels))).toEqual(['email-admin', 'in-app']);
  });

  it('calls an added channel (line-messaging) for admin events only', async () => {
    const line = fakeLine();
    const channels = createChannels({ ...options, extra: [line] });
    expect(names(channelsFor('BOOKING_APPROVED', channels))).not.toContain('line-messaging');

    const added = channelsFor('VISIT_CREATED', channels).find((c) => c.name === 'line-messaging');
    const event = { id: 1, type: 'VISIT_CREATED', entityId: null } as const;
    await added?.deliver(event);
    expect(line.deliver).toHaveBeenCalledWith(event);
  });

  it('leaves out the channels that are turned off', () => {
    const channels = createChannels({
      ...options,
      extra: [fakeLine()],
      disabled: ['email-admin', 'line-messaging'],
    });
    expect(names(channelsFor('BOOKING_CREATED', channels))).toEqual(['email-booker', 'in-app']);
  });

  it('refuses two channels with one name', () => {
    expect(() => createChannels({ ...options, extra: [fakeLine(), fakeLine()] })).toThrow(
      /line-messaging/,
    );
  });
});
