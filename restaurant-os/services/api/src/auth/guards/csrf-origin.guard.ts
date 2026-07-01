import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

const CSRF_COOKIE = 'csrf_token';
const CSRF_HEADER = 'x-csrf-token';
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

type CookieRequest = Request & {
  cookies?: Record<string, string | undefined>;
};

@Injectable()
export class CsrfOriginGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<CookieRequest>();
    const method = request.method.toUpperCase();

    if (!UNSAFE_METHODS.has(method)) {
      return true;
    }

    this.assertTrustedOrigin(request);
    if (this.isAuthSessionRoute(request)) {
      return true;
    }

    this.assertCsrfToken(request);

    return true;
  }

  private assertTrustedOrigin(request: Request) {
    const origin = this.originFromRequest(request);

    // CLI/integracoes server-to-server com Bearer normalmente nao enviam Origin.
    if (!origin) {
      return;
    }

    if (!this.allowedOrigins(request).has(origin)) {
      throw new ForbiddenException('Origem da requisicao nao autorizada.');
    }
  }

  private assertCsrfToken(request: CookieRequest) {
    const usesCookieSession = Boolean(
      request.cookies?.access_token || request.cookies?.refresh_token,
    );

    if (!usesCookieSession) {
      return;
    }

    const cookieToken = request.cookies?.[CSRF_COOKIE];
    const headerToken = request.header(CSRF_HEADER);

    if (!cookieToken || !headerToken || cookieToken !== headerToken) {
      throw new ForbiddenException('Token CSRF invalido ou ausente.');
    }
  }

  private originFromRequest(request: Request) {
    const origin = request.header('origin');
    if (origin) {
      return this.normalizeOrigin(origin);
    }

    const referer = request.header('referer');
    if (!referer) {
      return null;
    }

    try {
      return this.normalizeOrigin(new URL(referer).origin);
    } catch {
      return null;
    }
  }

  private isAuthSessionRoute(request: Request) {
    const path =
      request.path ?? request.originalUrl?.split('?')[0] ?? request.url ?? '';

    return (
      path.endsWith('/auth/login') ||
      path.endsWith('/auth/refresh') ||
      path.endsWith('/auth/logout')
    );
  }

  private allowedOrigins(request: Request) {
    const out = new Set<string>();
    const configured = [
      this.configService.get<string>('CORS_ORIGIN', ''),
      this.configService.get<string>('FRONTEND_URL', ''),
    ];

    for (const raw of configured) {
      raw
        ?.split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .forEach((value) => out.add(this.normalizeOrigin(value)));
    }

    const host = request.header('x-forwarded-host') ?? request.header('host');
    if (host) {
      const proto =
        request.header('x-forwarded-proto') ??
        (request.secure ? 'https' : request.protocol);
      out.add(this.normalizeOrigin(`${proto}://${host}`));
    }

    return out;
  }

  private normalizeOrigin(value: string) {
    try {
      return new URL(value).origin;
    } catch {
      return value.replace(/\/+$/, '');
    }
  }
}
