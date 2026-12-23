import type { Queryable } from '../db/client';
import { settings } from '../db/schema';
import type { DormIdentity } from './templates/layout';

/** Who the emails are from: the name and contact channels of the dorm profile. */
export async function loadDormIdentity(db: Queryable): Promise<DormIdentity> {
  const [row] = await db
    .select({
      name: settings.dormName,
      phone: settings.contactPhone,
      lineId: settings.lineId,
      email: settings.contactEmail,
    })
    .from(settings);
  return row ?? { name: '', phone: null, lineId: null, email: null };
}
