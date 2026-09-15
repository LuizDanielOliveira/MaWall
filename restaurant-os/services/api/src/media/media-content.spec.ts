import { assertMediaHeader } from './media-content';
import { MediaStorageError, type MediaContentType } from './media-storage';

function ftyp(...brands: string[]) {
  const bytes = Buffer.alloc(12 + brands.length * 4);
  bytes.writeUInt32BE(bytes.length);
  bytes.write('ftyp', 4);
  bytes.write(brands[0], 8);
  brands.slice(1).forEach((brand, index) => bytes.write(brand, 16 + index * 4));
  return bytes;
}

describe('media container signatures', () => {
  const fixtures: [MediaContentType, Buffer][] = [
    ['image/png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])],
    ['image/jpeg', Buffer.from([255, 216, 255, 224])],
    ['image/webp', Buffer.from('RIFF0000WEBPVP8X')],
    ['image/avif', ftyp('avif', 'mif1')],
    ['video/mp4', ftyp('isom', 'mp42')],
    [
      'video/webm',
      Buffer.from([
        0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d,
      ]),
    ],
  ];

  it.each(fixtures)(
    'accepts a %s signature and rejects HTML declared as that type',
    (type, bytes) => {
      expect(() => assertMediaHeader(bytes, type)).not.toThrow();
      expect(() =>
        assertMediaHeader(Buffer.from('<html><script>alert(1)</script>'), type),
      ).toThrow(MediaStorageError);
      expect(() => assertMediaHeader(Buffer.alloc(0), type)).toThrow(
        MediaStorageError,
      );
    },
  );

  it('does not classify AVIF or QuickTime containers as MP4', () => {
    expect(() => assertMediaHeader(ftyp('avif', 'isom'), 'video/mp4')).toThrow(
      MediaStorageError,
    );
    expect(() => assertMediaHeader(ftyp('qt  '), 'video/mp4')).toThrow(
      MediaStorageError,
    );
  });

  it('accepts a compatible MP4 brand but rejects an incomplete ftyp box', () => {
    const mp4 = ftyp('M4V ', 'mp42');
    expect(() => assertMediaHeader(mp4, 'video/mp4')).not.toThrow();
    mp4.writeUInt32BE(8192);
    expect(() => assertMediaHeader(mp4, 'video/mp4')).toThrow(
      MediaStorageError,
    );
  });

  it('does not strip high bits while comparing binary signatures', () => {
    const mp4 = ftyp('isom');
    mp4[4] |= 0x80;
    expect(() => assertMediaHeader(mp4, 'video/mp4')).toThrow(
      MediaStorageError,
    );
  });

  it('does not accept generic Matroska as WebM or a RIFF WAV as WebP', () => {
    expect(() =>
      assertMediaHeader(
        Buffer.concat([
          Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
          Buffer.from('matroska'),
        ]),
        'video/webm',
      ),
    ).toThrow(MediaStorageError);
    expect(() =>
      assertMediaHeader(Buffer.from('RIFF0000WAVEfmt '), 'image/webp'),
    ).toThrow(MediaStorageError);
  });

  it('requires WebM DocType inside the bounded EBML header, not in later payload text', () => {
    const misplaced = Buffer.from([
      0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d,
    ]);
    expect(() => assertMediaHeader(misplaced, 'video/webm')).toThrow(
      MediaStorageError,
    );
    misplaced[4] = 0x90;
    expect(() => assertMediaHeader(misplaced, 'video/webm')).toThrow(
      MediaStorageError,
    );
  });
});
