import { BadRequestException } from '@nestjs/common';
import { normalizeImageUrlInput } from './storefront-image-url';

/** Presentation belongs to this branch; earning rules still belong to the program. */
export type LoyaltyTeaser = {
  enabled: boolean;
  eyebrow: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  backgroundFrom: string;
  backgroundTo: string;
  textColor: string;
  accentColor: string;
  buttonLabel: string;
  destination: 'ACCOUNT' | 'COUPONS';
  showPoints: boolean;
  showRate: boolean;
};

export const DEFAULT_LOYALTY_TEASER: Readonly<LoyaltyTeaser> = Object.freeze({
  enabled: true,
  eyebrow: 'CLUBE DA CASA',
  title: 'Seu pedido vale recompensas',
  // O PADRAO E NOSSO e cabe em 2 linhas no celular de 360 px (revisao de UX
  // da R4, M3): o antigo ("Peça o que você gosta e troque...") dava 3, e a
  // linha "No celular" da aba mandava o dono encurtar um texto que ele nunca
  // escreveu. Os tres lugares andam juntos (loja `loyalty-teaser.ts` e os
  // dicionarios do painel); medido com `measure-storefront-phone-lines.mjs`.
  description: 'Peça e troque seus pontos por recompensas.',
  imageUrl: null,
  backgroundFrom: '#173F36',
  backgroundTo: '#0C2B25',
  textColor: '#FFFFFF',
  accentColor: '#F8CD81',
  buttonLabel: 'Conhecer o Clube',
  destination: 'ACCOUNT',
  showPoints: true,
  showRate: true,
});

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const TEXT_DIRECTIONAL_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/u;
const hasTextControls = (value: string): boolean =>
  TEXT_DIRECTIONAL_CONTROLS.test(value) ||
  [...value].some(
    (point) => point.charCodeAt(0) < 32 || point.charCodeAt(0) === 127,
  );
const keys = Object.keys(DEFAULT_LOYALTY_TEASER);
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= max &&
  !hasTextControls(value);

function luminanceChannels(channels: number[]): number {
  const linear = channels.map((value) => {
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

const colorChannels = (color: string): number[] =>
  [1, 3, 5].map(
    (start) => Number.parseInt(color.slice(start, start + 2), 16) / 255,
  );
const luminance = (color: string): number =>
  luminanceChannels(colorChannels(color));

export function teaserContrastRatio(
  foreground: string,
  background: string,
): number {
  if (!HEX_COLOR.test(foreground) || !HEX_COLOR.test(background)) return 0;
  const first = luminance(foreground),
    second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** sRGB gradient luminance is convex; its minimum can occur between the stops. */
export function teaserGradientContrastRatio(
  foreground: string,
  from: string,
  to: string,
): number {
  if (![foreground, from, to].every((color) => HEX_COLOR.test(color))) return 0;
  const first = colorChannels(from),
    second = colorChannels(to);
  const at = (position: number): number =>
    luminanceChannels(
      first.map((value, index) => value + (second[index] - value) * position),
    );
  let left = 0,
    right = 1;
  for (let index = 0; index < 40; index += 1) {
    const one = left + (right - left) / 3,
      two = right - (right - left) / 3;
    if (at(one) < at(two)) right = two;
    else left = one;
  }
  const minimum = Math.min(at(0), at(1), at((left + right) / 2));
  const maximum = Math.max(at(0), at(1));
  const textLuminance = luminance(foreground);
  if (textLuminance >= minimum && textLuminance <= maximum) return 1;
  const nearest = textLuminance < minimum ? minimum : maximum;
  return (
    (Math.max(textLuminance, nearest) + 0.05) /
    (Math.min(textLuminance, nearest) + 0.05)
  );
}

function shapeProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return 'Configure o Clube com um objeto completo.';
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(row, key))
  )
    return 'Envie somente os 13 campos da apresentação do Clube.';
  if (
    ['enabled', 'showPoints', 'showRate'].some(
      (key) => typeof row[key] !== 'boolean',
    )
  )
    return 'Os controles do Clube precisam estar ligados ou desligados.';
  if (
    !text(row.eyebrow, 24) ||
    !text(row.title, 48) ||
    !text(row.buttonLabel, 32)
  )
    return 'Confira o selo (24), título (48) e botão (32 caracteres) do Clube.';
  if (
    row.description !== null &&
    (typeof row.description !== 'string' ||
      row.description.length > 96 ||
      hasTextControls(row.description))
  )
    return 'A descrição do Clube deve ter até 96 caracteres.';
  if (
    row.imageUrl !== null &&
    (typeof row.imageUrl !== 'string' || row.imageUrl.length > 500)
  )
    return 'Confira a imagem do Clube.';
  if (
    ['backgroundFrom', 'backgroundTo', 'textColor', 'accentColor'].some(
      (key) => typeof row[key] !== 'string' || !HEX_COLOR.test(row[key]),
    )
  )
    return 'Use cores no formato #RRGGBB na apresentação do Clube.';
  if (row.destination !== 'ACCOUNT' && row.destination !== 'COUPONS')
    return 'Escolha Conta ou Cupons como destino do Clube.';
  if (
    teaserGradientContrastRatio(
      row.textColor as string,
      row.backgroundFrom as string,
      row.backgroundTo as string,
    ) < 4.5
  )
    return 'A cor do texto precisa ter contraste de pelo menos 4,5:1 em todo o gradiente do fundo.';
  return null;
}

/** Absent leaves settings untouched. Null restores the presentation defaults. */
export function normalizeLoyaltyTeaserInput(
  value: unknown,
  mediaBase: string | null | undefined,
): LoyaltyTeaser | null | undefined {
  if (value === undefined || value === null) return value;
  const problem = shapeProblem(value);
  if (problem) throw new BadRequestException(problem);
  const row = value as LoyaltyTeaser;
  return {
    enabled: row.enabled,
    eyebrow: row.eyebrow.trim(),
    title: row.title.trim(),
    description: row.description?.trim() || null,
    imageUrl:
      normalizeImageUrlInput(row.imageUrl, 'A imagem do Clube', mediaBase) ??
      null,
    backgroundFrom: row.backgroundFrom.toUpperCase(),
    backgroundTo: row.backgroundTo.toUpperCase(),
    textColor: row.textColor.toUpperCase(),
    accentColor: row.accentColor.toUpperCase(),
    buttonLabel: row.buttonLabel.trim(),
    destination: row.destination,
    showPoints: row.showPoints,
    showRate: row.showRate,
  };
}

/** A malformed/older stored object never leaks extra keys or invalid CSS to visitors. */
export function projectLoyaltyTeaser(
  value: unknown,
  mediaBase?: string | null,
): LoyaltyTeaser {
  if (value === undefined || value === null || shapeProblem(value))
    return { ...DEFAULT_LOYALTY_TEASER };
  const row = value as LoyaltyTeaser;
  // Ignore an unavailable/retired media origin without discarding the owner's copy.
  let imageUrl: string | null = null;
  try {
    imageUrl =
      normalizeImageUrlInput(row.imageUrl, 'A imagem do Clube', mediaBase) ??
      null;
  } catch {
    /* fallback art */
  }
  return {
    ...normalizeLoyaltyTeaserInput({ ...row, imageUrl: null }, mediaBase)!,
    imageUrl,
  };
}
