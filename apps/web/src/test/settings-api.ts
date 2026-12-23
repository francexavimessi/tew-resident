import type { Settings } from '@tew-resident/shared/schemas/settings';
import { vi } from 'vitest';

import { ApiError } from '@/lib/api/error';

import { makeSettings } from './settings-fixtures';

type Call = (method: string, path: string, options: { body?: object }) => Promise<unknown>;

/**
 * GET and PUT /api/admin/settings of one dorm, kept here. `saved` is what the server has: change it
 * to be another admin.
 */
export function fakeSettingsApi(overrides: Partial<Settings> = {}) {
  const server = { saved: makeSettings(overrides) };
  const apiRequest = vi.fn<Call>((method, path, { body }) => {
    if (path !== '/api/admin/settings') {
      return Promise.reject(new ApiError(404, 'NOT_FOUND', path));
    }
    if (method === 'PUT') server.saved = { ...server.saved, ...body };
    return Promise.resolve(server.saved);
  });
  /** The bodies that were sent. */
  const sent = () => apiRequest.mock.calls.filter(([m]) => m === 'PUT').map(([, , o]) => o.body);
  return { server, apiRequest, sent };
}
