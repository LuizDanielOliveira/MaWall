import {
  MEDIA_ERROR,
  MediaStorageError,
  type MediaContentType,
} from './media-storage';

/** Container signatures only: no promise of codec support or full decoding. */
export function assertMediaHeader(
  header: Uint8Array,
  contentType: MediaContentType | 'application/pdf',
): void {
  const bytes = Buffer.from(
    header.buffer,
    header.byteOffset,
    header.byteLength,
  );
  const text = (start: number, end: number) =>
    bytes.toString('latin1', start, end);
  let matches = false;
  switch (contentType) {
    case 'application/pdf':
      matches =
        bytes.length >= 8 && /^%PDF-1\.[0-7]|^%PDF-2\.0/.test(text(0, 8));
      break;
    case 'image/jpeg':
      matches =
        bytes.length >= 3 &&
        bytes[0] === 0xff &&
        bytes[1] === 0xd8 &&
        bytes[2] === 0xff;
      break;
    case 'image/png':
      matches =
        bytes.length >= 8 &&
        bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      break;
    case 'image/webp':
      matches =
        bytes.length >= 16 &&
        text(0, 4) === 'RIFF' &&
        text(8, 12) === 'WEBP' &&
        ['VP8 ', 'VP8L', 'VP8X'].includes(text(12, 16));
      break;
    case 'image/avif':
    case 'video/mp4': {
      if (bytes.length < 16 || text(4, 8) !== 'ftyp') break;
      const boxSize = bytes.readUInt32BE(0);
      // A bounded, complete ftyp box prevents accepting arbitrary later text.
      if (boxSize < 16 || boxSize > bytes.length || boxSize % 4 !== 0) break;
      const brands = [text(8, 12)];
      for (let offset = 16; offset < boxSize; offset += 4)
        brands.push(text(offset, offset + 4));
      const avif = brands.some((brand) => brand === 'avif' || brand === 'avis');
      matches =
        contentType === 'image/avif'
          ? avif
          : !avif &&
            brands.some((brand) =>
              /^(?:isom|iso[2-9]|mp4[12]|avc1|dash|M4V |MSNV)$/.test(brand),
            );
      break;
    }
    case 'video/webm':
      // EBML plus an explicit WebM DocType; generic Matroska is not WebM.
      matches = isWebmHeader(bytes);
      break;
  }
  if (!matches) {
    throw new MediaStorageError(
      MEDIA_ERROR.OBJECT_MISMATCH,
      'O conteúdo recebido não corresponde ao formato informado.',
    );
  }
}

function isWebmHeader(bytes: Buffer): boolean {
  if (!bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])))
    return false;
  const size = ebmlInteger(bytes, 4, false);
  if (!size || size.value > bytes.length - size.end) return false;
  const end = size.end + size.value;
  let offset = size.end;
  let webm = false;
  while (offset < end) {
    const id = ebmlInteger(bytes, offset, true);
    const fieldSize = id && ebmlInteger(bytes, id.end, false);
    if (!id || !fieldSize || fieldSize.value > end - fieldSize.end)
      return false;
    if (id.value === 0x4282) {
      if (
        webm ||
        fieldSize.value !== 4 ||
        bytes.toString('latin1', fieldSize.end, fieldSize.end + 4) !== 'webm'
      )
        return false;
      webm = true;
    }
    offset = fieldSize.end + fieldSize.value;
  }
  return webm;
}

function ebmlInteger(
  bytes: Buffer,
  offset: number,
  keepMarker: boolean,
): { value: number; end: number } | null {
  const first = bytes[offset];
  if (first === undefined || first === 0) return null;
  let mask = 0x80;
  let width = 1;
  while (!(first & mask)) {
    mask >>= 1;
    width++;
  }
  if (width > (keepMarker ? 4 : 8) || offset + width > bytes.length)
    return null;
  let value = keepMarker ? first : first & (mask - 1);
  for (let index = 1; index < width; index++)
    value = value * 256 + bytes[offset + index];
  return Number.isSafeInteger(value) ? { value, end: offset + width } : null;
}
