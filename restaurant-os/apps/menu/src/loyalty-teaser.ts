/** Presentation only: balances and earning rates come from the account/program. */
export type LoyaltyTeaserPresentation = {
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
export const DEFAULT_LOYALTY_TEASER: LoyaltyTeaserPresentation = {
  enabled: true, eyebrow: 'CLUBE DA CASA', title: 'Seu pedido vale recompensas',
  // 2 linhas a 360 px (revisao de UX da R4, M3); igual ao padrao da API.
  description: 'Peça e troque seus pontos por recompensas.', imageUrl: null,
  backgroundFrom: '#173F36', backgroundTo: '#0C2B25', textColor: '#FFFFFF', accentColor: '#F8CD81',
  buttonLabel: 'Conhecer o Clube', destination: 'ACCOUNT', showPoints: true, showRate: true,
};
/** Old cached payloads keep the default banner; malformed fields never enter CSS. */
export function loyaltyTeaserPresentation(value: unknown): LoyaltyTeaserPresentation {
  const result = { ...DEFAULT_LOYALTY_TEASER };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const input = value as Record<string, unknown>;
  for (const key of ['enabled', 'showPoints', 'showRate'] as const) {
    if (typeof input[key] === 'boolean') result[key] = input[key];
  }
  for (const [key, max] of [['eyebrow', 24], ['title', 48], ['buttonLabel', 32]] as const) {
    if (typeof input[key] === 'string' && input[key].trim() && input[key].length <= max) result[key] = input[key].trim();
  }
  if (input.description === null || typeof input.description === 'string' && input.description.length <= 96) result.description = input.description as string | null;
  if (typeof input.imageUrl === 'string' && input.imageUrl.length <= 500 && /^https:\/\//i.test(input.imageUrl)) {
    try { const url = new URL(input.imageUrl); if (!url.username && !url.password) result.imageUrl = url.href; } catch { /* default artwork */ }
  }
  for (const key of ['backgroundFrom', 'backgroundTo', 'textColor', 'accentColor'] as const) {
    if (typeof input[key] === 'string' && /^#[0-9a-f]{6}$/i.test(input[key])) result[key] = input[key];
  }
  if (input.destination === 'COUPONS') result.destination = 'COUPONS';
  return result;
}
export function readableAccentText(hex: string): '#000000' | '#FFFFFF' {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const luminance = .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
  const blackContrast = (luminance + .05) / .05;
  const whiteContrast = 1.05 / (luminance + .05);
  return blackContrast >= whiteContrast ? '#000000' : '#FFFFFF';
}
