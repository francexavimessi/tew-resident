import { bookerItemsSchema } from '@tew-resident/shared/schemas/booker';

import { apiRequest } from '@/lib/api/client';

/** What the booker session sees now. 401 without one. */
export const readBookerItems = () =>
  apiRequest('GET', '/api/booker/items', { schema: bookerItemsSchema });
