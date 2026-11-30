/** Client side of chat attachments: which files are accepted and how pictures are prepared before upload. */

export type AttachmentKind = 'image' | 'pdf' | 'text';

export const MAX_ATTACHMENTS = 4;
/** Longest side of a picture after downscaling in the browser. */
export const MAX_IMAGE_SIDE = 2048;
const MB = 1024 * 1024;
const LIMITS: Record<AttachmentKind, { bytes: number; label: string }> = {
  image: { bytes: 5 * MB, label: '5 MB' },
  pdf: { bytes: 20 * MB, label: '20 MB' },
  text: { bytes: 200 * 1024, label: '200 KB' },
};
const TEXT_EXTENSIONS = ['txt', 'md', 'markdown', 'csv', 'json'];

/** `accept` for the file picker: no `capture`, so Android offers camera, gallery and files. */
export const ACCEPT = ['image/jpeg', 'image/png', 'image/webp', 'image/*', 'application/pdf', ...TEXT_EXTENSIONS.map((ext) => `.${ext}`)].join(',');

export const UNSUPPORTED = 'Dateityp nicht unterstützt. Erlaubt sind Bilder (JPEG, PNG, WebP), PDF und Textdateien (txt, md, csv, json).';

/** Kind of a picked file by type and name; the server checks the content again. */
export function attachmentKind(file: { name: string; type: string }): AttachmentKind | undefined {
  const extension = file.name.includes('.') ? file.name.split('.').at(-1)!.toLowerCase() : '';
  // Every picture the browser can decode is re-encoded as JPEG; SVG is a document, not a picture.
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') return 'image';
  if (file.type === 'application/pdf' || extension === 'pdf') return 'pdf';
  if (TEXT_EXTENSIONS.includes(extension)) return 'text';
  return undefined;
}

/** German error for a file over its limit, or undefined when it fits. Pictures are checked after downscaling. */
export function sizeError(kind: AttachmentKind, bytes: number): string | undefined {
  const limit = LIMITS[kind];
  if (bytes <= limit.bytes) return undefined;
  const what = kind === 'image' ? 'Bild' : kind === 'pdf' ? 'PDF' : 'Textdatei';
  return `${what} zu gross (max. ${limit.label}).`;
}

/** Target size for a picture so its longest side is at most `max`, keeping the aspect ratio. */
export function fitWithin(width: number, height: number, max = MAX_IMAGE_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Name of the re-encoded picture: same base name, `.jpg`. */
export function jpegName(name: string): string {
  const base = name.replace(/\.[^.]*$/, '') || 'Foto';
  return `${base}.jpg`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / MB).toFixed(1).replace('.', ',')} MB`;
}

/**
 * Downscales a picture to at most 2048 px and re-encodes it as JPEG. Drawing it on a
 * canvas drops all metadata (EXIF, GPS); the phone's rotation is applied first.
 */
export async function prepareImage(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Das Bild kann nicht gelesen werden.');
  }
  const { width, height } = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  // JPEG has no transparency: screenshots with transparent areas get a white background.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Das Bild kann nicht gelesen werden.');
  return blob;
}
