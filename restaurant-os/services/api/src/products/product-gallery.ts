import { BadRequestException } from '@nestjs/common';
import {
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

export const PRODUCT_GALLERY_MAX_IMAGES = 7;
export const PRODUCT_GALLERY_URL_MAX_LENGTH = 2048;

const INVALID_MESSAGE =
  'Informe até 7 URLs HTTPS públicas de imagens, sem repetição, credenciais ou fragmentos.';

/** Stores references only: the API never fetches, resolves or proxies media. */
export function normalizeProductGalleryImageUrls(value: unknown): string[] {
  if (value === undefined) return [];
  const invalid = () =>
    new BadRequestException({
      code: 'PRODUCT_GALLERY_IMAGE_URLS_INVALID',
      message: INVALID_MESSAGE,
    });
  if (!Array.isArray(value) || value.length > PRODUCT_GALLERY_MAX_IMAGES) {
    throw invalid();
  }
  const seen = new Set<string>();
  return Array.from(value, (entry: unknown) => {
    if (
      typeof entry !== 'string' ||
      entry.length > PRODUCT_GALLERY_URL_MAX_LENGTH
    ) {
      throw invalid();
    }
    const trimmed = entry.trim();
    let url: URL;
    try {
      url = new URL(trimmed);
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
      /[\\#]/.test(trimmed) ||
      Array.from(trimmed).some(
        (character) =>
          character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
      ) ||
      !host.includes('.') ||
      /^[\d.]+$/.test(host) ||
      host.includes(':') ||
      /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|home\.arpa)$/.test(
        host,
      )
    ) {
      throw invalid();
    }
    url.hostname = host;
    const normalized = url.toString();
    if (
      normalized.length > PRODUCT_GALLERY_URL_MAX_LENGTH ||
      seen.has(normalized)
    ) {
      throw invalid();
    }
    seen.add(normalized);
    return normalized;
  });
}

@ValidatorConstraint({ name: 'productGalleryImageUrls', async: false })
export class IsProductGalleryImageUrls implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    try {
      normalizeProductGalleryImageUrls(value);
      return true;
    } catch {
      return false;
    }
  }

  defaultMessage(): string {
    return INVALID_MESSAGE;
  }
}
