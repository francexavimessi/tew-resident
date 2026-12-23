import { logoAlt } from '@tew-resident/shared/photo-alt';
import type {
  HeroImageChanges,
  Settings,
  SettingsChanges,
} from '@tew-resident/shared/schemas/settings';
import { and, asc, eq, inArray, like, sql } from 'drizzle-orm';

import type { Database, Queryable, Transaction } from '../../db/client';
import { dormImages, files, notificationDeliveries, settings } from '../../db/schema';
import { DomainError, GENERIC_MESSAGES, orNotFound } from '../../http/errors';
import { PUBLIC_FILE_KINDS } from '../../storage/uploads';
import { type AuditEntry, recordAudit, fieldsOf } from '../audit/log';
import { atEnd, lockList, reorderList } from '../catalog/admin-list';
import type { FileRow, FilesService } from '../files/service';
import { mediaSrc } from '../public/gallery';
import { privateFileUrl } from './payment-info';

/**
 * The one row of settings and the pictures that belong to it (AC-31, AC-44, AC-51, AC-52).
 *
 * Every change locks the row first, so two admins take turns. Only the fields that were sent are
 * written: two admins who save different fields both keep their change, and of the same field the
 * later one stays. A change and its audit row are one transaction. The audit row names the fields
 * that are different now, never their values; saving what is there already records nothing.
 */
export interface SettingsService {
  read(): Promise<Settings>;
  update(adminId: string, changes: SettingsChanges): Promise<void>;
  /** Replaces the picture, or removes it with null. The old file goes once this is committed. */
  setPicture(adminId: string, picture: PictureName, data: Buffer | null): Promise<void>;
  addHeroImage(adminId: string, data: Buffer, altText: string): Promise<void>;
  updateHeroImage(adminId: string, id: string, changes: HeroImageChanges): Promise<void>;
  removeHeroImage(adminId: string, id: string): Promise<void>;
  reorderHeroImages(adminId: string, ids: readonly string[]): Promise<void>;
}

const PICTURES = {
  logo: { kind: 'DORM_IMAGE', column: 'logoFileId' },
  paymentQr: { kind: 'PAYMENT_QR', column: 'paymentQrFileId' },
} as const;
export type PictureName = keyof typeof PICTURES;

/** What PUT can change. */
const EDITABLE = {
  dormName: settings.dormName,
  tagline: settings.tagline,
  description: settings.description,
  addressLine: settings.addressLine,
  subdistrict: settings.subdistrict,
  district: settings.district,
  province: settings.province,
  postalCode: settings.postalCode,
  mapUrl: settings.mapUrl,
  geoLat: settings.geoLat,
  geoLng: settings.geoLng,
  contactPhone: settings.contactPhone,
  lineId: settings.lineId,
  contactEmail: settings.contactEmail,
  holdHours: settings.holdHours,
  depositInstructions: settings.depositInstructions,
  requireDepositSlip: settings.requireDepositSlip,
  bookingRequestsPerDay: settings.bookingRequestsPerDay,
  waterRateSatang: settings.waterRateSatang,
  electricRateSatang: settings.electricRateSatang,
  billIssueDay: settings.billIssueDay,
  billDueDay: settings.billDueDay,
  adminNotifyEmail: settings.adminNotifyEmail,
  paymentAccountName: settings.paymentAccountName,
  paymentBankName: settings.paymentBankName,
  paymentAccountNumber: settings.paymentAccountNumber,
  promptpayId: settings.promptpayId,
} satisfies Record<keyof SettingsChanges, unknown>;

const SETTINGS_ROW = eq(settings.id, 1);

async function lockSettings(tx: Transaction) {
  const [row] = await tx
    .select({
      editable: EDITABLE,
      logoFileId: settings.logoFileId,
      paymentQrFileId: settings.paymentQrFileId,
    })
    .from(settings)
    .where(SETTINGS_ROW)
    .for('update');
  if (!row) throw new Error('the settings row (id = 1) is missing');
  return row;
}

/** A position on the map needs both numbers. */
function assertWholePosition({ geoLat, geoLng }: Pick<SettingsChanges, 'geoLat' | 'geoLng'>) {
  if ((geoLat === null) === (geoLng === null)) return;
  throw new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
    fields: { [geoLat === null ? 'geoLat' : 'geoLng']: 'กรุณากรอกละติจูดและลองจิจูดให้ครบทั้งคู่' },
  });
}

const isPublicFile = inArray(files.kind, [...PUBLIC_FILE_KINDS]);

async function readSettings(db: Queryable, isMailConfigured: boolean): Promise<Settings> {
  const [[row], heroImages, failedEmails] = await Promise.all([
    db
      .select({
        editable: EDITABLE,
        paymentQrFileId: settings.paymentQrFileId,
        logoFileId: files.id,
      })
      .from(settings)
      .leftJoin(files, and(eq(files.id, settings.logoFileId), isPublicFile))
      .where(SETTINGS_ROW),
    db
      .select({ id: dormImages.id, fileId: dormImages.fileId, altText: dormImages.altText })
      .from(dormImages)
      .innerJoin(files, eq(files.id, dormImages.fileId))
      .where(isPublicFile)
      .orderBy(asc(dormImages.sortOrder), asc(dormImages.createdAt), asc(dormImages.id)),
    db.$count(
      notificationDeliveries,
      and(
        eq(notificationDeliveries.status, 'FAILED'),
        // Every email channel is named email-…
        like(notificationDeliveries.channel, 'email-%'),
        sql`${notificationDeliveries.updatedAt} > now() - interval '24 hours'`,
      ),
    ),
  ]);
  if (!row) throw new Error('the settings row (id = 1) is missing');
  const { editable, paymentQrFileId, logoFileId } = row;
  return {
    ...editable,
    paymentQrUrl: paymentQrFileId === null ? null : privateFileUrl(paymentQrFileId),
    logo:
      logoFileId === null ? null : { src: mediaSrc(logoFileId), alt: logoAlt(editable.dormName) },
    heroImages: heroImages.map(({ id, fileId, altText }) => ({
      id,
      src: mediaSrc(fileId),
      altText,
    })),
    mail: { isConfigured: isMailConfigured, failedLast24Hours: failedEmails },
  };
}

export function createSettingsService({
  db,
  files: storedFiles,
  isMailConfigured,
}: {
  db: Database;
  files: FilesService;
  isMailConfigured: boolean;
}): SettingsService {
  const audit = (tx: Transaction, adminId: string, entry: AuditEntry) =>
    recordAudit(tx, { kind: 'ADMIN', userId: adminId }, entry);
  const settingsChanged = (tx: Transaction, adminId: string, fields: string[]) =>
    audit(tx, adminId, { action: 'SETTINGS_UPDATED', entity: 'settings', data: { fields } });

  /**
   * Stores an upload and then runs the transaction that refers to it. Pictures take seconds to
   * process, so this happens before the transaction. If that fails, the file is removed again; if
   * it was committed after all, deleting the row only clears the reference (ON DELETE SET NULL).
   */
  async function withUpload(
    upload: Parameters<FilesService['upload']>[0],
    run: (tx: Transaction, file: FileRow) => Promise<void>,
  ): Promise<void> {
    const file = await storedFiles.upload(upload);
    try {
      await db.transaction((tx) => run(tx, file));
    } catch (error) {
      // The first error is the one to report; housekeeping (T24) finds what is left.
      await storedFiles.deleteFile(file.id).catch(() => false);
      throw error;
    }
  }

  /** Deletes the row now; the caller removes what is stored after the commit. */
  const deleteFileRow = async (tx: Transaction, fileId: string) =>
    (
      await tx.delete(files).where(eq(files.id, fileId)).returning({ storageKey: files.storageKey })
    )[0];

  return {
    read: () => readSettings(db, isMailConfigured),

    update: (adminId, changes) =>
      db.transaction(async (tx) => {
        const { editable } = await lockSettings(tx);
        const changed = Object.fromEntries(
          Object.entries(changes).filter(
            ([name, value]) =>
              value !== undefined && value !== editable[name as keyof SettingsChanges],
          ),
        ) as SettingsChanges;
        const fields = fieldsOf(changed);
        if (fields.length === 0) return;
        if ('geoLat' in changed || 'geoLng' in changed) {
          assertWholePosition({ ...editable, ...changed });
        }
        await tx.update(settings).set(changed).where(SETTINGS_ROW);
        await settingsChanged(tx, adminId, fields);
      }),

    async setPicture(adminId, picture, data) {
      const { kind, column } = PICTURES[picture];
      let old: Pick<FileRow, 'storageKey'> | undefined;
      const replace = async (tx: Transaction, fileId: string | null) => {
        const oldId = (await lockSettings(tx))[column];
        if (oldId === fileId) return;
        await tx
          .update(settings)
          .set({ [column]: fileId })
          .where(SETTINGS_ROW);
        if (oldId !== null) old = await deleteFileRow(tx, oldId);
        await settingsChanged(tx, adminId, [picture]);
      };
      if (data === null) await db.transaction((tx) => replace(tx, null));
      else await withUpload({ kind, data }, (tx, file) => replace(tx, file.id));
      if (old) await storedFiles.deleteStored(old);
    },

    addHeroImage: (adminId, data, altText) =>
      withUpload({ kind: 'DORM_IMAGE', data }, async (tx, file) => {
        await lockList(tx, dormImages);
        const [image] = await tx
          .insert(dormImages)
          .values({ fileId: file.id, altText, sortOrder: atEnd(dormImages) })
          .returning({ id: dormImages.id });
        await audit(tx, adminId, {
          action: 'HERO_IMAGE_CREATED',
          entity: 'hero_image',
          entityId: image?.id,
        });
      }),

    updateHeroImage: (adminId, id, changes) =>
      db.transaction(async (tx) => {
        const [image] = await tx
          .update(dormImages)
          .set(changes)
          .where(eq(dormImages.id, id))
          .returning({ id: dormImages.id });
        orNotFound(image);
        await audit(tx, adminId, {
          action: 'HERO_IMAGE_UPDATED',
          entity: 'hero_image',
          entityId: id,
          data: { fields: fieldsOf(changes) },
        });
      }),

    async removeHeroImage(adminId, id) {
      const old = await db.transaction(async (tx) => {
        await lockList(tx, dormImages);
        const [image] = await tx
          .delete(dormImages)
          .where(eq(dormImages.id, id))
          .returning({ fileId: dormImages.fileId });
        const { fileId } = orNotFound(image);
        await audit(tx, adminId, {
          action: 'HERO_IMAGE_DELETED',
          entity: 'hero_image',
          entityId: id,
        });
        return deleteFileRow(tx, fileId);
      });
      if (old) await storedFiles.deleteStored(old);
    },

    reorderHeroImages: (adminId, ids) =>
      db.transaction(async (tx) => {
        await reorderList(tx, dormImages, ids);
        await audit(tx, adminId, { action: 'HERO_IMAGE_REORDERED', entity: 'hero_image' });
      }),
  };
}
