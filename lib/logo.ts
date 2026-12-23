import 'server-only';
import sharp from 'sharp';

export const LOGO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_LOGO_UPLOAD = 8 * 1024 * 1024;

/** Check, square-fit and shrink an uploaded logo to at most 600px, as PNG (keeps transparency). */
export async function processLogo(file: File): Promise<{ mime: 'image/png'; data: Buffer } | { error: string }> {
  if (!LOGO_TYPES.has(file.type)) return { error: 'Upload the logo as a JPEG, PNG or WebP image.' };
  if (file.size > MAX_LOGO_UPLOAD) return { error: 'That image is over 8 MB. Use a smaller file.' };
  try {
    const data = await sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(600, 600, { fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9, palette: true, quality: 90 })
      .toBuffer();
    if (data.length > 2 * 1024 * 1024) return { error: 'That logo is too detailed. Try a simpler or smaller image.' };
    return { mime: 'image/png', data };
  } catch {
    return { error: "We couldn't read that image. Try a different file." };
  }
}

/** Booking photos: fix rotation, shrink to 1600px, JPEG ~80%, and strip metadata (including GPS). */
export async function processPhoto(file: File): Promise<Buffer | null> {
  try {
    return await sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 60_000_000 })
      .rotate()
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
  } catch {
    return null;
  }
}
