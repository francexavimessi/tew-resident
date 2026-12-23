import {
  type PhotoCategory,
  placeholderAlt,
  roomPhotoAlt,
  roomTypePhotoAlt,
} from '@tew-resident/shared/photo-alt';
import {
  type GalleryItem,
  type MediaRef,
  PLACEHOLDER_SRC,
} from '@tew-resident/shared/schemas/public';

import { OG_VARIANT } from '../../storage/uploads';

/**
 * Gallery and cover of a room (plan A3, AC-40, AC-43), as pure functions over photo rows that the
 * read model has already limited to public files:
 *   gallery = room photos, then room type photos, each by sort order, with the cover moved first;
 *   cover   = room cover → first room photo → type cover → first type photo → placeholder.
 * The same cover is the card picture, the first gallery item and (as og.jpg) the og:image.
 * Alt text is the admin's, else generated from the room (photo-alt.ts).
 */

export interface PublicPhoto {
  fileId: string;
  /** Stored variants of the file, to know whether it has an og.jpg. */
  variants: readonly string[];
  isCover: boolean;
  sortOrder: number;
  category: PhotoCategory;
  altText: string | null;
  caption: string | null;
}

export interface GalleryRoom {
  number: string;
  typeName: string;
  sizeSqm: number;
}

export interface RoomPictures {
  cover: MediaRef;
  ogImage: string;
  gallery: GalleryItem[];
}

export const mediaSrc = (fileId: string) => `/media/${fileId}`;

const PLACEHOLDER_OG = `${PLACEHOLDER_SRC}/${OG_VARIANT}`;

/** og:image of a picture: its og.jpg if it has one, else the placeholder's. */
export function ogImageOf(file: { fileId: string; variants: readonly string[] } | null): string {
  return file?.variants.includes(OG_VARIANT)
    ? `${mediaSrc(file.fileId)}/${OG_VARIANT}`
    : PLACEHOLDER_OG;
}

/** Photos in display order: sort order, then file id so equal sort orders stay stable. */
function ordered(photos: readonly PublicPhoto[]): PublicPhoto[] {
  return [...photos].sort((a, b) => a.sortOrder - b.sortOrder || a.fileId.localeCompare(b.fileId));
}

/** The cover of one list (a room's or a type's): its cover photo, else its first photo. */
function coverOf(photos: readonly PublicPhoto[]): PublicPhoto | undefined {
  return photos.find((photo) => photo.isCover) ?? photos[0];
}

export function roomPictures(
  room: GalleryRoom,
  roomPhotos: readonly PublicPhoto[],
  typePhotos: readonly PublicPhoto[],
  dormName: string,
): RoomPictures {
  const own = ordered(roomPhotos);
  const shared = ordered(typePhotos);

  const toItem = (photo: PublicPhoto, ofRoom: boolean): GalleryItem => ({
    src: mediaSrc(photo.fileId),
    alt:
      photo.altText?.trim() ||
      (ofRoom
        ? roomPhotoAlt({
            roomNumber: room.number,
            typeName: room.typeName,
            sizeSqm: room.sizeSqm,
            category: photo.category,
          })
        : roomTypePhotoAlt({
            typeName: room.typeName,
            sizeSqm: room.sizeSqm,
            category: photo.category,
          })),
    category: photo.category,
    caption: photo.caption,
  });

  const items = [
    ...own.map((photo) => ({ photo, item: toItem(photo, true) })),
    ...shared.map((photo) => ({ photo, item: toItem(photo, false) })),
  ];
  const coverPhoto = coverOf(own) ?? coverOf(shared);

  if (coverPhoto === undefined) {
    const placeholder: GalleryItem = {
      src: PLACEHOLDER_SRC,
      alt: placeholderAlt(dormName),
      category: null,
      caption: null,
    };
    return {
      cover: { src: placeholder.src, alt: placeholder.alt },
      ogImage: PLACEHOLDER_OG,
      gallery: [placeholder],
    };
  }

  const first = items.find(({ photo }) => photo === coverPhoto);
  if (first === undefined) throw new Error('cover is not in the gallery');
  return {
    cover: { src: first.item.src, alt: first.item.alt },
    ogImage: ogImageOf(coverPhoto),
    gallery: [first.item, ...items.filter((entry) => entry !== first).map(({ item }) => item)],
  };
}
