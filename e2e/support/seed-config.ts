/**
 * Expected values come from the seed config the e2e database was made from, never from numbers
 * written in the specs: another dorm's config (E2E_SEED_CONFIG) runs the same specs.
 */
import {
  type PlannedRoom,
  planRooms,
  readSeedConfig,
  type SeedConfig,
} from '../../apps/api/src/seed/config-schema.ts';
import { SEED_CONFIG_PATH } from './stack.ts';

export interface ExpectedFloor {
  number: number;
  /** In the order the config lists them (the floor plan's order). */
  rooms: PlannedRoom[];
}

export interface ExpectedDorm {
  config: SeedConfig;
  rooms: PlannedRoom[];
  /** Top floor first, as the public pages list them. */
  floors: ExpectedFloor[];
}

let cached: Promise<ExpectedDorm> | undefined;

async function load(): Promise<ExpectedDorm> {
  const config = await readSeedConfig(SEED_CONFIG_PATH);
  const rooms = planRooms(config);
  const numbers = [...new Set(rooms.map((room) => room.floorNumber))].sort((a, b) => b - a);
  const floors = numbers.map((number) => ({
    number,
    rooms: rooms
      .filter((room) => room.floorNumber === number)
      .sort((a, b) => a.sortOrder - b.sortOrder),
  }));
  return { config, rooms, floors };
}

/** The seeded dorm, read once per worker. */
export function expectedDorm(): Promise<ExpectedDorm> {
  cached ??= load();
  return cached;
}
