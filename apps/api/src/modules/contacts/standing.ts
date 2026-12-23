import type { ContactStanding } from '@tew-resident/shared/schemas/contacts';
import { and, eq, isNull, or } from 'drizzle-orm';

import { type Queryable, queryAll } from '../../db/client';
import { blocklistEntries } from '../../db/schema';
import { type ContactHistory, contactHistory } from './history';
import type { Contact } from './policy';

type Blocks = ContactStanding['blocks'];

async function activeBlocks(db: Queryable, { email, phone }: Contact): Promise<Blocks> {
  const { kind, value, removedAt } = blocklistEntries;
  const found = await db
    .select({
      kind,
      id: blocklistEntries.id,
      reason: blocklistEntries.reason,
      createdAt: blocklistEntries.createdAt,
    })
    .from(blocklistEntries)
    .where(
      and(
        isNull(removedAt),
        or(and(eq(kind, 'EMAIL'), eq(value, email)), and(eq(kind, 'PHONE'), eq(value, phone))),
      ),
    );
  const blockOf = (which: 'EMAIL' | 'PHONE') => {
    const block = found.find((entry) => entry.kind === which);
    if (!block) return null;
    return { id: block.id, reason: block.reason, createdAt: block.createdAt.toISOString() };
  };
  return { email: blockOf('EMAIL'), phone: blockOf('PHONE') };
}

/** What an admin reads before deciding about a booking or a visit (AC-53). */
export async function contactStanding(db: Queryable, contact: Contact): Promise<ContactStanding> {
  const [history, blocks] = await queryAll<[ContactHistory, Blocks]>(
    db,
    () => contactHistory(db, contact),
    () => activeBlocks(db, contact),
  );
  return { history, blocks };
}
