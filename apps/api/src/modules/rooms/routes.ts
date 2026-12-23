import { idParamsSchema, removalSchema } from '@tew-resident/shared/schemas/fields';
import {
  adminPhotosSchema,
  newPhotoFieldsSchema,
  photoChangesSchema,
  photoOrderSchema,
  photoParamsSchema,
} from '@tew-resident/shared/schemas/photos';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import { roomTypeSchema } from '@tew-resident/shared/schemas/room-types';
import {
  adminRoomSchema,
  archivedSchema,
  maintenanceSchema,
  newRoomSchema,
  removalReportSchema,
  removeRoomsSchema,
  roomChangesSchema,
} from '@tew-resident/shared/schemas/rooms';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { orNotFound } from '../../http/errors';
import { readUpload, requireFile } from '../files/multipart';
import type { FilesService } from '../files/service';
import { readRoomTypes } from '../room-types/service';
import { listArchived, readRoom } from './admin-read-model';
import { createRoom, updateRoom } from './admin.service';
import type { PhotoOwner } from './photo-list';
import { createPhotosService } from './photos.service';
import { removeRooms, singleResult } from './removal';
import { restoreRoom } from './restore';
import { setMaintenance } from './room-state';

const ADMIN = { access: 'ADMIN' } as const;

/**
 * Rooms in the back office (AC-17, AC-18, AC-39, AC-40). The floor plan and "create many" are with
 * the floors (floors/routes.ts).
 *
 *   POST   /api/admin/rooms                    → 201, the room
 *   GET    /api/admin/rooms/:id                archived ones too
 *   PATCH  /api/admin/rooms/:id                changes what is sent → the room
 *   PUT    /api/admin/rooms/:id/maintenance    {on} → the room
 *   DELETE /api/admin/rooms/:id                {result: DELETED | ARCHIVED}
 *   POST   /api/admin/rooms/remove             {roomIds, dryRun?} → what became of each
 *   GET    /api/admin/rooms/archived           archived floors and rooms
 *   POST   /api/admin/rooms/:id/restore        → the room
 *
 * Photos of a room, and of a type with /room-types in place of /rooms. Each answers with all photos
 * of that room or type:
 *
 *   POST   /api/admin/rooms/:id/photos         upload `file` with category, altText, caption → 201
 *   PUT    /api/admin/rooms/:id/photos/order   {photoIds}
 *   PATCH  /api/admin/photos/:photoId          {category?, altText?, caption?, isCover?: true}
 *   DELETE /api/admin/photos/:photoId
 *
 *   PUT, DELETE  /api/admin/room-types/:id/floor-plan   upload `file`, or remove → the type
 */
export const roomsRoutes: FastifyPluginCallback<{ db: Database; files: FilesService }> = (
  instance,
  { db, files },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);
  const room = dataEnvelope(adminRoomSchema);
  const show = async (id: string) => ({ data: await readRoom(db, id) });

  app.post(
    '/api/admin/rooms',
    { config: ADMIN, schema: { body: newRoomSchema, response: { 201: room } } },
    async ({ user, body }, reply) =>
      reply.code(201).send(await show(await createRoom(db, user.id, body))),
  );

  app.get(
    '/api/admin/rooms/archived',
    { config: ADMIN, schema: { response: { 200: dataEnvelope(archivedSchema) } } },
    async () => ({ data: await listArchived(db) }),
  );

  app.get(
    '/api/admin/rooms/:id',
    { config: ADMIN, schema: { params: idParamsSchema, response: { 200: room } } },
    ({ params }) => show(params.id),
  );

  app.patch(
    '/api/admin/rooms/:id',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, body: roomChangesSchema, response: { 200: room } },
    },
    async ({ user, params, body }) => {
      await updateRoom(db, user.id, params.id, body);
      return show(params.id);
    },
  );

  app.put(
    '/api/admin/rooms/:id/maintenance',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, body: maintenanceSchema, response: { 200: room } },
    },
    async ({ user, params, body }) => {
      await setMaintenance(db, user.id, params.id, body.on);
      return show(params.id);
    },
  );

  app.delete(
    '/api/admin/rooms/:id',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, response: { 200: dataEnvelope(removalSchema) } },
    },
    async ({ user, params }) => {
      const report = await removeRooms({ db, files }, user.id, [params.id], { dryRun: false });
      return { data: singleResult(report.rooms) };
    },
  );

  app.post(
    '/api/admin/rooms/remove',
    {
      config: ADMIN,
      schema: { body: removeRoomsSchema, response: { 200: dataEnvelope(removalReportSchema) } },
    },
    async ({ user, body: { roomIds, dryRun } }) => ({
      data: await removeRooms({ db, files }, user.id, roomIds, { dryRun }),
    }),
  );

  app.post(
    '/api/admin/rooms/:id/restore',
    { config: ADMIN, schema: { params: idParamsSchema, response: { 200: room } } },
    async ({ user, params }) => {
      await restoreRoom(db, user.id, params.id);
      return show(params.id);
    },
  );

  // Photos
  const photos = createPhotosService({ db, files });
  const photoList = dataEnvelope(adminPhotosSchema);

  for (const [path, ownerOf] of [
    ['/api/admin/rooms/:id/photos', (id: string): PhotoOwner => ({ roomId: id })],
    ['/api/admin/room-types/:id/photos', (id: string): PhotoOwner => ({ roomTypeId: id })],
  ] as const) {
    app.post(
      path,
      { config: ADMIN, schema: { params: idParamsSchema, response: { 201: photoList } } },
      async (request, reply) => {
        const owner = ownerOf(request.params.id);
        const upload = await readUpload(request);
        const fields = newPhotoFieldsSchema.parse(upload.fields);
        const data = await photos.add(request.user.id, owner, requireFile(upload), fields);
        return reply.code(201).send({ data });
      },
    );

    app.put(
      `${path}/order`,
      {
        config: ADMIN,
        schema: { params: idParamsSchema, body: photoOrderSchema, response: { 200: photoList } },
      },
      async ({ user, params, body }) => ({
        data: await photos.reorder(user.id, ownerOf(params.id), body.photoIds),
      }),
    );
  }

  app.patch(
    '/api/admin/photos/:photoId',
    {
      config: ADMIN,
      schema: { params: photoParamsSchema, body: photoChangesSchema, response: { 200: photoList } },
    },
    async ({ user, params, body }) => ({
      data: await photos.update(user.id, params.photoId, body),
    }),
  );

  app.delete(
    '/api/admin/photos/:photoId',
    { config: ADMIN, schema: { params: photoParamsSchema, response: { 200: photoList } } },
    async ({ user, params }) => ({ data: await photos.remove(user.id, params.photoId) }),
  );

  const floorPlan = '/api/admin/room-types/:id/floor-plan';
  const withType = {
    config: ADMIN,
    schema: { params: idParamsSchema, response: { 200: dataEnvelope(roomTypeSchema) } },
  };
  const showType = async (id: string) => ({ data: orNotFound((await readRoomTypes(db, id))[0]) });

  app.put(floorPlan, withType, async (request) => {
    const { id } = request.params;
    await photos.setFloorPlan(request.user.id, id, requireFile(await readUpload(request)));
    return showType(id);
  });
  app.delete(floorPlan, withType, async ({ user, params }) => {
    await photos.setFloorPlan(user.id, params.id, null);
    return showType(params.id);
  });

  done();
};
