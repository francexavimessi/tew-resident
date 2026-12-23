import {
  amenityChangesSchema,
  amenitySchema,
  moveInFeeChangesSchema,
  moveInFeeSchema,
  nearbyPlaceChangesSchema,
  nearbyPlaceSchema,
  newAmenitySchema,
  newMoveInFeeSchema,
  newNearbyPlaceSchema,
  newRoomTagSchema,
  roomTagChangesSchema,
  roomTagSchema,
} from '@tew-resident/shared/schemas/catalog';
import type { FastifyPluginCallback } from 'fastify';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { registerAdminList } from './admin-list-routes';
import { createAmenityList } from './amenities';
import { createMoveInFeeList } from './move-in-fees';
import { createNearbyPlaceList } from './nearby-places';
import { createRoomTagList } from './tags';

/** The four catalogs (AC-42), each with the routes of admin-list-routes.ts. */
export const catalogRoutes: FastifyPluginCallback<{ db: Database }> = (app, { db }, done) => {
  app.addHook('onSend', noStore);
  registerAdminList(app, '/api/admin/room-tags', createRoomTagList(db), {
    item: roomTagSchema,
    create: newRoomTagSchema,
    change: roomTagChangesSchema,
  });
  registerAdminList(app, '/api/admin/amenities', createAmenityList(db), {
    item: amenitySchema,
    create: newAmenitySchema,
    change: amenityChangesSchema,
  });
  registerAdminList(app, '/api/admin/move-in-fees', createMoveInFeeList(db), {
    item: moveInFeeSchema,
    create: newMoveInFeeSchema,
    change: moveInFeeChangesSchema,
  });
  registerAdminList(app, '/api/admin/nearby-places', createNearbyPlaceList(db), {
    item: nearbyPlaceSchema,
    create: newNearbyPlaceSchema,
    change: nearbyPlaceChangesSchema,
  });
  done();
};
