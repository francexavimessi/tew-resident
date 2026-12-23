import {
  newRoomTypeSchema,
  roomTypeChangesSchema,
  roomTypeSchema,
} from '@tew-resident/shared/schemas/room-types';
import type { FastifyPluginCallback } from 'fastify';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { registerAdminList } from '../catalog/admin-list-routes';
import type { FilesService } from '../files/service';
import { createRoomTypeList } from './service';

/** /api/admin/room-types, with the routes of catalog/admin-list-routes.ts. */
export const roomTypesRoutes: FastifyPluginCallback<{ db: Database; files: FilesService }> = (
  app,
  { db, files },
  done,
) => {
  app.addHook('onSend', noStore);
  registerAdminList(app, '/api/admin/room-types', createRoomTypeList(db, files), {
    item: roomTypeSchema,
    create: newRoomTypeSchema,
    change: roomTypeChangesSchema,
  });
  done();
};
