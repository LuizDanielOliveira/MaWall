import type { ConfigService } from '@nestjs/config';

const PUBLIC_API_PREFIX = '/api/public/v1';

type ConfigReader = Pick<ConfigService, 'get'>;

export type BrowserCorsDecision = {
  origin: string | false;
  credentials: boolean;
  exposedHeaders: string[];
};

export class BrowserOriginConfigurationError extends Error {
  constructor(readonly variable: string) {
    super(`Invalid browser origin configuration in ${variable}.`);
    this.name = 'BrowserOriginConfigurationError';
  }
}

/**
 * A single source of truth for browser trust.
 *
 * Administrative origins may carry ambient cookies. The public storefront is
 * deliberately limited to the anonymous public API and never receives
 * credentialed CORS. Request Host/X-Forwarded-Host are not configuration and
 * therefore never become trusted origins here.
 */
export class BrowserOriginPolicy {
  private readonly administrativeOrigins: ReadonlySet<string>;
  private readonly publicOrigins: ReadonlySet<string>;

  constructor(config: ConfigReader) {
    this.administrativeOrigins = new Set([
      ...configuredOrigins(
        config.get<string>('CORS_ORIGIN', '') ?? '',
        'CORS_ORIGIN',
      ),
      ...configuredOrigins(
        config.get<string>('FRONTEND_URL', '') ?? '',
        'FRONTEND_URL',
      ),
    ]);
    this.publicOrigins = new Set(
      configuredOrigins(
        config.get<string>('PUBLIC_STORE_ORIGIN', '') ?? '',
        'PUBLIC_STORE_ORIGIN',
      ),
    );
  }

  isAdministrativeOrigin(origin: string | undefined): boolean {
    const normalized = normalizeRequestOrigin(origin);
    return normalized !== null && this.administrativeOrigins.has(normalized);
  }

  isPublicOrigin(origin: string | undefined): boolean {
    const normalized = normalizeRequestOrigin(origin);
    return normalized !== null && this.publicOrigins.has(normalized);
  }

  isPublicApiPath(path: string | undefined): boolean {
    const pathname = (path ?? '').split('?')[0] ?? '';
    return (
      pathname === PUBLIC_API_PREFIX ||
      pathname.startsWith(`${PUBLIC_API_PREFIX}/`)
    );
  }

  corsDecision(
    path: string | undefined,
    origin: string | undefined,
  ): BrowserCorsDecision {
    const normalized = normalizeRequestOrigin(origin);
    if (!normalized) return deniedCors();

    if (this.administrativeOrigins.has(normalized)) {
      return allowedCors(normalized, true);
    }

    if (this.isPublicApiPath(path) && this.publicOrigins.has(normalized)) {
      return allowedCors(normalized, false);
    }

    return deniedCors();
  }
}

export function configuredOrigins(raw: string, variable: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const normalized = normalizeOrigin(entry);
      if (!normalized) throw new BrowserOriginConfigurationError(variable);
      return normalized;
    });
}

export function normalizeRequestOrigin(raw: string | undefined): string | null {
  if (!raw || raw.trim().toLowerCase() === 'null') return null;
  return normalizeOrigin(raw);
}

function normalizeOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== '/' && url.pathname !== '') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function allowedCors(
  origin: string,
  credentials: boolean,
): BrowserCorsDecision {
  return {
    origin,
    credentials,
    exposedHeaders: ['x-request-id', 'traceparent'],
  };
}

function deniedCors(): BrowserCorsDecision {
  return {
    origin: false,
    credentials: false,
    exposedHeaders: ['x-request-id', 'traceparent'],
  };
}
