import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const CSRF_COOKIE = 'csrf_token';
const CSRF_HEADER = 'x-csrf-token';
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

type CookieRequest = {
  cookies?: Record<string, string | undefined>;
  header(name: string): string | undefined;
  method: string;
  originalUrl?: string;
  path?: string;
  protocol: string;
  secure: boolean;
  url?: string;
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

    const hasTrustedOrigin = this.assertTrustedOrigin(request);
    if (this.isAuthSessionRoute(request)) {
      return true;
    }

    this.assertCsrfToken(request, hasTrustedOrigin);

    return true;
  }

  private assertTrustedOrigin(request: CookieRequest) {
    const origin = this.originFromRequest(request);

    // CLI/integracoes server-to-server com Bearer normalmente nao enviam Origin.
    if (!origin) {
      return false;
    }

    if (!this.allowedOrigins(request).has(origin)) {
      throw new ForbiddenException('Origem da requisicao nao autorizada.');
    }

    return true;
  }

  private assertCsrfToken(request: CookieRequest, hasTrustedOrigin: boolean) {
    const usesCookieSession = Boolean(
      request.cookies?.access_token || request.cookies?.refresh_token,
    );

    if (!usesCookieSession) {
      return;
    }

    const cookieToken = request.cookies?.[CSRF_COOKIE];
    const headerToken = request.header(CSRF_HEADER);

    if (cookieToken && headerToken && cookieToken === headerToken) {
      return;
    }

    if (
      !cookieToken &&
      hasTrustedOrigin &&
      this.looksLikeIssuedCsrfToken(headerToken)
    ) {
      return;
    }

    throw new ForbiddenException('Token CSRF invalido ou ausente.');
  }

  private looksLikeIssuedCsrfToken(token: string | undefined) {
    return Boolean(token && /^[A-Za-z0-9_-]{32,256}$/.test(token));
  }

  private originFromRequest(request: CookieRequest) {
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

  private pathOf(request: CookieRequest) {
    return (
      request.path ?? request.originalUrl?.split('?')[0] ?? request.url ?? ''
    );
  }

  /**
   * Superficie da loja publica.
   *
   * E o unico consumidor legitimo vindo de OUTRA origem, e e anonima: nenhuma
   * rota daqui le sessao, e o cliente manda `credentials: 'omit'`. Sem
   * autoridade ambiente nao ha o que um CSRF sequestrar — o que protege o
   * pedido publico e o teto por IP, o token de cotacao e a chave de
   * idempotencia, nao este guarda.
   *
   * O escopo e estreito de proposito. `PUBLIC_STORE_ORIGIN` vale AQUI e so
   * aqui; promove-la a origem confiavel global faria um XSS na pagina publica
   * alcancar `/auth/refresh` com a mesma bencao que o admin tem, que e
   * exatamente o raio de explosao que separar os dois apps evita.
   */
  private isPublicStoreRoute(request: CookieRequest) {
    const path = this.pathOf(request);
    return path === '/api/public/v1' || path.startsWith('/api/public/v1/');
  }

  private isAuthSessionRoute(request: CookieRequest) {
    const path = this.pathOf(request);

    return (
      path.endsWith('/auth/login') ||
      path.endsWith('/auth/refresh') ||
      path.endsWith('/auth/logout') ||
      path.endsWith('/auth/password-reset/request') ||
      path.endsWith('/auth/account-action/complete')
    );
  }

  private allowedOrigins(request: CookieRequest) {
    const out = new Set<string>();
    const configured = [
      this.configService.get<string>('CORS_ORIGIN', ''),
      this.configService.get<string>('FRONTEND_URL', ''),
      // Escopo estreito: so vale na superficie publica. Veja isPublicStoreRoute.
      this.isPublicStoreRoute(request)
        ? this.configService.get<string>('PUBLIC_STORE_ORIGIN', '')
        : '',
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
