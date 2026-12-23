import { inArray, sql } from 'drizzle-orm';

import type { Transaction } from '../db/client';
import { bookings, rooms, tenancies, users } from '../db/schema';

/**
 * Demo activity (`seed --demo-activity`, plan T4): bookings, residents and closed rooms, so a fresh
 * install shows every room status (AC-26, QA-P1-PUB-01). Every person is made up:
 *   name  "ผู้ทดสอบ N"   email  demoN@example.invalid (a reserved domain)   phone  0800000NNN
 * Residents have no password, so nobody can log in as them. Bookings are verified WEB bookings,
 * as if the booker had confirmed their email (consent and verification set).
 *
 * Rooms are picked by a fixed pseudo-random order, so the same config always gives the same result.
 */

export interface DemoRoom {
  id: string;
  rentSatang: number;
  depositSatang: number;
}

export interface DemoPlan {
  occupied: number;
  pending: number;
  approved: number;
  maintenance: number;
}

export interface DemoActivitySummary extends DemoPlan {
  available: number;
}

/**
 * How many rooms get each state: about half occupied, a few reserved (pending and approved) and
 * closed, the rest available. From 5 rooms up every state gets at least one room, and at least one
 * room is always left available.
 */
export function planDemoStatuses(roomCount: number): DemoPlan {
  if (roomCount <= 1) return { occupied: 0, pending: 0, approved: 0, maintenance: 0 };
  const plan: DemoPlan = {
    occupied: Math.floor(roomCount / 2),
    pending: Math.max(1, Math.floor(roomCount / 12)),
    approved: Math.max(1, Math.floor(roomCount / 25)),
    maintenance: Math.max(1, Math.floor(roomCount / 25)),
  };
  const total = () => plan.occupied + plan.pending + plan.approved + plan.maintenance;
  // Small dorms: keep one room available, taking from groups of 2+ first, then from any group.
  const order: (keyof DemoPlan)[] = ['occupied', 'pending', 'maintenance', 'approved'];
  while (total() > roomCount - 1) {
    const key = order.find((name) => plan[name] > 1) ?? order.find((name) => plan[name] > 0);
    if (key === undefined) break;
    plan[key] -= 1;
  }
  return plan;
}

/** mulberry32: a tiny deterministic generator, so demo data is the same on every install. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: readonly T[]): T[] {
  const random = generator(20_261_216);
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

function demoContact(n: number) {
  return {
    name: `ผู้ทดสอบ ${n}`,
    email: `demo${n}@example.invalid`,
    phone: `0800000${String(n).padStart(3, '0')}`,
  };
}

/** Today in Asia/Bangkok, plus `days`, as computed by the database clock. */
const bangkokDate = (days: number) =>
  sql`((now() AT TIME ZONE 'Asia/Bangkok')::date + ${days}::int)`;

/** Creates the demo activity on `demoRooms` (all live, all AVAILABLE so far). */
export async function createDemoActivity(
  tx: Transaction,
  demoRooms: readonly DemoRoom[],
  { holdHours }: { holdHours: number },
): Promise<DemoActivitySummary> {
  const plan = planDemoStatuses(demoRooms.length);
  const order = shuffled(demoRooms);
  const take = (count: number) => order.splice(0, count);
  const occupiedRooms = take(plan.occupied);
  const pendingRooms = take(plan.pending);
  const approvedRooms = take(plan.approved);
  const maintenanceRooms = take(plan.maintenance);

  let next = 0;
  const nextContact = () => demoContact((next += 1));

  if (occupiedRooms.length > 0) {
    const contacts = occupiedRooms.map(() => nextContact());
    const residents = await tx
      .insert(users)
      .values(
        contacts.map((contact) => ({
          fullName: contact.name,
          email: contact.email,
          phone: contact.phone,
          role: 'RESIDENT' as const,
          // No password: the set-password link (P2) is the only way in.
          passwordHash: null,
        })),
      )
      .returning({ id: users.id, email: users.email });
    const residentByEmail = new Map(residents.map((resident) => [resident.email, resident.id]));

    await tx.insert(tenancies).values(
      occupiedRooms.map((room, index) => {
        const userId = residentByEmail.get(contacts[index]?.email ?? '');
        if (userId === undefined) throw new Error('demo resident was not created');
        return {
          roomId: room.id,
          userId,
          status: 'ACTIVE' as const,
          startDate: bangkokDate(-30 * ((index % 12) + 1)),
          monthlyRentSatang: room.rentSatang,
          depositSatang: room.depositSatang,
          startWaterReading: 100 + index * 7,
          startElectricReading: 1_000 + index * 37,
        };
      }),
    );
  }

  const bookingRows = [
    ...pendingRooms.map((room) => ({ room, status: 'PENDING' as const })),
    ...approvedRooms.map((room) => ({ room, status: 'APPROVED' as const })),
  ];
  if (bookingRows.length > 0) {
    await tx.insert(bookings).values(
      bookingRows.map(({ room, status }, index) => {
        const contact = nextContact();
        return {
          roomId: room.id,
          status,
          source: 'WEB' as const,
          moveInDate: bangkokDate(7 * ((index % 4) + 1)),
          contactName: contact.name,
          contactEmail: contact.email,
          contactPhone: contact.phone,
          quotedRentSatang: room.rentSatang,
          quotedDepositSatang: room.depositSatang,
          holdExpiresAt:
            status === 'PENDING' ? sql`now() + make_interval(hours => ${holdHours}::int)` : null,
          consentAt: sql`now()`,
          emailVerifiedAt: sql`now()`,
          decidedAt: status === 'APPROVED' ? sql`now()` : null,
        };
      }),
    );
  }

  if (maintenanceRooms.length > 0) {
    await tx
      .update(rooms)
      .set({ isUnderMaintenance: true })
      .where(
        inArray(
          rooms.id,
          maintenanceRooms.map((room) => room.id),
        ),
      );
  }

  return {
    ...plan,
    available: demoRooms.length - plan.occupied - plan.pending - plan.approved - plan.maintenance,
  };
}
