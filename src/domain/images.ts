/** Uploaded images (settings images, client logos) are PNG or JPEG of at most 1 MB. */
export const MAX_IMAGE_BYTES = 1024 * 1024;

export type ImageKind = { ext: 'png' | 'jpg'; type: 'image/png' | 'image/jpeg' };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The image kind from its magic bytes; the file name and declared type are not trusted. */
export function imageKind(b: Uint8Array): ImageKind | null {
  if (PNG_SIGNATURE.every((v, i) => b[i] === v)) return { ext: 'png', type: 'image/png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  return null;
}
