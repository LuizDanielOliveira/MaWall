import { BadRequestException } from '@nestjs/common';

export const PRODUCT_VIDEO_URL_MAX_LENGTH = 2048;

/** Direct public media only. The API never fetches or proxies this URL. */
export function normalizeProductVideoUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const invalid = () =>
    new BadRequestException({
      code: 'PRODUCT_VIDEO_URL_INVALID',
      message:
        'Informe uma URL HTTPS pública e direta de vídeo MP4 ou WebM, sem senha ou fragmento.',
    });
  if (
    typeof value !== 'string' ||
    value.length > PRODUCT_VIDEO_URL_MAX_LENGTH
  ) {
    throw invalid();
  }
  const normalized = value.trim();
  if (!normalized) return null;
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw invalid();
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.port ||
    /[\\#]/.test(normalized) ||
    Array.from(normalized).some(
      (character) =>
        character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
    ) ||
    url.toString().length > PRODUCT_VIDEO_URL_MAX_LENGTH ||
    !host.includes('.') ||
    /^[\d.]+$/.test(host) ||
    host.includes(':') ||
    /(?:^|\.)(?:localhost|local|internal|lan|home)$/.test(host) ||
    !/\.(?:mp4|webm)$/i.test(url.pathname)
  ) {
    throw invalid();
  }
  return url.toString();
}
