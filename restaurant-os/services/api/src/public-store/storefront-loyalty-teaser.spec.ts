import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateStorefrontDto } from './dto/update-storefront.dto';
import {
  DEFAULT_LOYALTY_TEASER,
  normalizeLoyaltyTeaserInput,
  projectLoyaltyTeaser,
  teaserContrastRatio,
  teaserGradientContrastRatio,
} from './storefront-loyalty-teaser';

const mediaBase = 'https://media.example.test/public';
const valid = { ...DEFAULT_LOYALTY_TEASER };

async function dto(value: unknown) {
  return validate(
    plainToInstance(UpdateStorefrontDto, { loyaltyTeaser: value }),
    {
      whitelist: true,
      forbidNonWhitelisted: true,
    },
  );
}

describe('branch Club presentation', () => {
  it('accepts the complete 13-field shape, allows reset and leaves absent settings untouched', async () => {
    expect(Object.keys(valid)).toHaveLength(13);
    expect(await dto(valid)).toEqual([]);
    expect(await dto(null)).toEqual([]);
    expect(await dto(undefined)).toEqual([]);
    expect(normalizeLoyaltyTeaserInput(undefined, mediaBase)).toBeUndefined();
    expect(normalizeLoyaltyTeaserInput(null, mediaBase)).toBeNull();
  });

  it.each(['enabled', 'showPoints', 'showRate'])(
    'rejects missing, null and text for %s',
    async (key) => {
      const missing: Partial<typeof valid> = { ...valid };
      delete missing[key as keyof typeof missing];
      for (const value of [
        missing,
        { ...valid, [key]: null },
        { ...valid, [key]: 'true' },
      ]) {
        expect(await dto(value)).not.toEqual([]);
        expect(() => normalizeLoyaltyTeaserInput(value, mediaBase)).toThrow(
          BadRequestException,
        );
      }
    },
  );

  it('rejects unknown nested keys and arrays before JSON can reach settings', async () => {
    for (const value of [
      { ...valid, pointsPerReal: 1000 },
      [],
      { title: 'Só título' },
    ]) {
      expect(await dto(value)).not.toEqual([]);
      expect(() => normalizeLoyaltyTeaserInput(value, mediaBase)).toThrow(
        BadRequestException,
      );
    }
  });

  it('bounds every text and color, restricts destination and rejects blank/control copy', async () => {
    for (const value of [
      { ...valid, eyebrow: 'e'.repeat(25) },
      { ...valid, title: 't'.repeat(49) },
      { ...valid, buttonLabel: 'b'.repeat(33) },
      { ...valid, description: 'd'.repeat(97) },
      { ...valid, imageUrl: 'x'.repeat(501) },
      { ...valid, backgroundFrom: 'red' },
      { ...valid, accentColor: '#ABC' },
      { ...valid, destination: 'https://evil.invalid' },
    ])
      expect(await dto(value)).not.toEqual([]);
    for (const value of [
      { ...valid, title: ' ' },
      { ...valid, eyebrow: 'A\u202eB' },
      { ...valid, buttonLabel: 'A\nB' },
    ])
      expect(() => normalizeLoyaltyTeaserInput(value, mediaBase)).toThrow(
        BadRequestException,
      );
  });

  it('requires readable text on both gradient endpoints and explains a rejected color', () => {
    expect(teaserContrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 8);
    expect(
      teaserContrastRatio(valid.textColor, valid.backgroundFrom),
    ).toBeGreaterThanOrEqual(4.5);
    expect(() =>
      normalizeLoyaltyTeaserInput(
        { ...valid, backgroundTo: '#FFFFFF' },
        mediaBase,
      ),
    ).toThrow(/4,5:1/);
    expect(() =>
      normalizeLoyaltyTeaserInput(
        { ...valid, textColor: '#173F36' },
        mediaBase,
      ),
    ).toThrow(/contraste/);
  });

  it('rejects unreadable intermediate colors even when both stops independently pass', () => {
    expect(teaserContrastRatio('#000000', '#FF0000')).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(teaserContrastRatio('#000000', '#008C00')).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      teaserGradientContrastRatio('#000000', '#FF0000', '#008C00'),
    ).toBeLessThan(4.5);
    expect(() =>
      normalizeLoyaltyTeaserInput(
        {
          ...valid,
          textColor: '#000000',
          backgroundFrom: '#FF0000',
          backgroundTo: '#008C00',
        },
        mediaBase,
      ),
    ).toThrow(/todo o gradiente/);
    expect(teaserGradientContrastRatio('#767676', '#000000', '#FFFFFF')).toBe(
      1,
    );
    expect(
      teaserGradientContrastRatio(
        valid.textColor,
        valid.backgroundFrom,
        valid.backgroundTo,
      ),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      teaserGradientContrastRatio('#000000', '#FFFFFF', '#FFFFFF'),
    ).toBeCloseTo(21, 8);
  });

  it('uses the existing media-origin rule and still permits clearing without storage', () => {
    expect(
      normalizeLoyaltyTeaserInput(
        { ...valid, imageUrl: `${mediaBase}/club.webp` },
        mediaBase,
      )?.imageUrl,
    ).toBe(`${mediaBase}/club.webp`);
    for (const imageUrl of [
      'http://media.example.test/club.webp',
      'https://tracking.invalid/club.webp',
      'data:image/png;base64,eA==',
    ])
      expect(() =>
        normalizeLoyaltyTeaserInput({ ...valid, imageUrl }, mediaBase),
      ).toThrow(BadRequestException);
    expect(() =>
      normalizeLoyaltyTeaserInput(
        { ...valid, imageUrl: `${mediaBase}/club.webp` },
        null,
      ),
    ).toThrow(BadRequestException);
    expect(
      normalizeLoyaltyTeaserInput({ ...valid, imageUrl: null }, null)?.imageUrl,
    ).toBeNull();
  });

  it('projects typed safe defaults for old/null/malformed settings without extra private keys', () => {
    for (const value of [
      null,
      undefined,
      {},
      [],
      { ...valid, secret: 'never public' },
      { ...valid, textColor: 'var(--private)' },
    ])
      expect(projectLoyaltyTeaser(value, mediaBase)).toEqual(valid);
    const projected = projectLoyaltyTeaser(
      {
        ...valid,
        title: '  Clube da filial  ',
        imageUrl: 'https://retired.invalid/club.webp',
        showRate: false,
      },
      mediaBase,
    );
    expect(projected).toEqual({
      ...valid,
      title: 'Clube da filial',
      imageUrl: null,
      showRate: false,
    });
    expect(Object.keys(projected).sort()).toEqual(Object.keys(valid).sort());
  });
});
