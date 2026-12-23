import { idParamsSchema, orderSchema } from '@tew-resident/shared/schemas/fields';
import { paymentInfoSchema } from '@tew-resident/shared/schemas/payment-info';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import {
  heroImageChangesSchema,
  heroImageFieldsSchema,
  settingsChangesSchema,
  settingsSchema,
  testEmailResultSchema,
} from '@tew-resident/shared/schemas/settings';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import type { Mailer } from '../../mail/mailer';
import { readUpload, requireFile } from '../files/multipart';
import type { FilesService } from '../files/service';
import { getPaymentInfo } from './payment-info';
import { createSettingsService } from './service';
import { sendTestEmail } from './test-email';

const ADMIN = { access: 'ADMIN' } as const;

export interface SettingsRoutesOptions {
  db: Database;
  files: FilesService;
  /** Null without SMTP_URL. */
  mailer: Mailer | null;
  /** AUTH_HMAC_KEY */
  hmacKey: string;
}

/**
 * Settings of the dorm (AC-31, AC-44, AC-51, AC-52). Every route but the last two answers with all
 * settings as they are saved now.
 *
 *   GET, PUT      /api/admin/settings                    PUT changes the fields that are sent
 *   POST, DELETE  /api/admin/settings/logo               upload, or remove
 *   PUT, DELETE   /api/admin/settings/payment-qr         upload, or remove
 *   POST          /api/admin/settings/hero-images        upload with the text field altText
 *   PUT           /api/admin/settings/hero-images/order  {ids}
 *   PATCH, DELETE /api/admin/settings/hero-images/:id    {altText}
 *   POST          /api/admin/settings/test-email         to the saved admin address
 *   GET           /api/my/payment-info                   any account
 *
 * Uploads are multipart with the picture in `file` (modules/files/multipart.ts).
 */
export const settingsRoutes: FastifyPluginCallback<SettingsRoutesOptions> = (
  instance,
  { db, files, mailer, hmacKey },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  const settings = createSettingsService({ db, files, isMailConfigured: mailer !== null });
  app.addHook('onSend', noStore);

  const response = { 200: dataEnvelope(settingsSchema) };
  const current = async () => ({ data: await settings.read() });

  app.get('/api/admin/settings', { config: ADMIN, schema: { response } }, current);

  app.put(
    '/api/admin/settings',
    { config: ADMIN, schema: { body: settingsChangesSchema, response } },
    async (request) => {
      await settings.update(request.user.id, request.body);
      return current();
    },
  );

  for (const { method, path, picture } of [
    { method: 'POST', path: '/api/admin/settings/logo', picture: 'logo' },
    { method: 'PUT', path: '/api/admin/settings/payment-qr', picture: 'paymentQr' },
  ] as const) {
    app.route({
      method,
      url: path,
      config: ADMIN,
      schema: { response },
      handler: async (request) => {
        const file = requireFile(await readUpload(request));
        await settings.setPicture(request.user.id, picture, file);
        return current();
      },
    });
    app.delete(path, { config: ADMIN, schema: { response } }, async (request) => {
      await settings.setPicture(request.user.id, picture, null);
      return current();
    });
  }

  app.post(
    '/api/admin/settings/hero-images',
    { config: ADMIN, schema: { response } },
    async (request) => {
      const upload = await readUpload(request);
      const { altText } = heroImageFieldsSchema.parse(upload.fields);
      await settings.addHeroImage(request.user.id, requireFile(upload), altText);
      return current();
    },
  );

  app.put(
    '/api/admin/settings/hero-images/order',
    { config: ADMIN, schema: { body: orderSchema, response } },
    async (request) => {
      await settings.reorderHeroImages(request.user.id, request.body.ids);
      return current();
    },
  );

  app.patch(
    '/api/admin/settings/hero-images/:id',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, body: heroImageChangesSchema, response },
    },
    async (request) => {
      await settings.updateHeroImage(request.user.id, request.params.id, request.body);
      return current();
    },
  );

  app.delete(
    '/api/admin/settings/hero-images/:id',
    { config: ADMIN, schema: { params: idParamsSchema, response } },
    async (request) => {
      await settings.removeHeroImage(request.user.id, request.params.id);
      return current();
    },
  );

  app.post(
    '/api/admin/settings/test-email',
    { config: ADMIN, schema: { response: { 200: dataEnvelope(testEmailResultSchema) } } },
    async () => ({ data: await sendTestEmail({ db, mailer, hmacKey }) }),
  );

  app.get(
    '/api/my/payment-info',
    { config: { access: 'AUTH' }, schema: { response: { 200: dataEnvelope(paymentInfoSchema) } } },
    async () => ({ data: await getPaymentInfo(db) }),
  );

  done();
};
