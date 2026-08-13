import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';
import { BrowserOriginPolicy } from '../../security/browser-origin-policy';
import {
  CSRF_TRANSPORT_KEY,
  type NonCookieMutationTransport,
} from '../decorators/csrf-transport.decorator';
import { PUBLIC_ROUTE_KEY } from '../decorators/public-route.decorator';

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
  private readonly origins: BrowserOriginPolicy;

  constructor(
    configService: ConfigService,
    private readonly reflector?: Reflector,
  ) {
    this.origins = new BrowserOriginPolicy(configService);
  }

  canActivate(context: ExecutionContext) {
    if (typeof context.getType === 'function' && context.getType() !== 'http') {
      return true;
    }
    const request = context.switchToHttp().getRequest<CookieRequest>();
    const method = request.method.toUpperCase();

    if (!UNSAFE_METHODS.has(method)) {
      return true;
    }

    const usesCookieSession = this.usesCookieSession(request);
    this.assertTrustedOrigin(context, request, usesCookieSession);

    // These public bootstrap routes do not authenticate with a stale cookie.
    // They still require a trusted Origin when a browser sends session cookies,
    // but cannot require a CSRF cookie before a session exists.
    if (this.isSessionBootstrapRoute(request)) return true;

    if (usesCookieSession) this.assertCsrfToken(request);

    return true;
  }

  private assertTrustedOrigin(
    context: ExecutionContext,
    request: CookieRequest,
    usesCookieSession: boolean,
  ) {
    const origin = request.header('origin');
    if (!origin) {
      if (usesCookieSession) {
        throw new ForbiddenException(
          'Origin obrigatoria para sessao por cookie.',
        );
      }
      // A falta de Origin nao prova que a chamada veio de servidor. Somente
      // uma credencial Bearer explicita ou um handler que declara e valida um
      // callback assinado pode sair da fronteira de navegador. Rotas publicas
      // anonimas (login, reset, pedido/quote) continuam exigindo a origem real.
      if (this.isExplicitNonCookieTransport(context, request)) return;
      throw new ForbiddenException(
        'Origin obrigatoria para mutacao sem transporte assinado.',
      );
    }

    const allowed = this.origins.isAdministrativeOrigin(origin)
      ? true
      : !usesCookieSession &&
        this.origins.isPublicApiPath(this.pathOf(request)) &&
        this.origins.isPublicOrigin(origin);
    if (!allowed) {
      throw new ForbiddenException('Origem da requisicao nao autorizada.');
    }

    if (
      usesCookieSession &&
      request.header('sec-fetch-site')?.toLowerCase() === 'cross-site'
    ) {
      throw new ForbiddenException('Contexto cross-site nao autorizado.');
    }
  }

  private isExplicitNonCookieTransport(
    context: ExecutionContext,
    request: CookieRequest,
  ): boolean {
    const authorization = request.header('authorization')?.trim() ?? '';
    const targets = [context.getHandler(), context.getClass()];
    const publicReason = this.reflector?.getAllAndOverride<string>(
      PUBLIC_ROUTE_KEY,
      targets,
    );
    // Em rota protegida o JwtAuthGuard que roda depois valida a assinatura e o
    // contexto do Bearer. Em rota publica ele seria apenas texto controlado
    // pelo navegador e nao pode virar passe para remover Origin.
    if (
      this.reflector &&
      !publicReason &&
      /^Bearer\s+\S+$/i.test(authorization)
    ) {
      return true;
    }

    const transport =
      this.reflector?.getAllAndOverride<NonCookieMutationTransport>(
        CSRF_TRANSPORT_KEY,
        targets,
      );
    return transport === 'signed-webhook' || transport === 'provider-callback';
  }

  private assertCsrfToken(request: CookieRequest) {
    const cookieToken = request.cookies?.[CSRF_COOKIE];
    const headerToken = request.header(CSRF_HEADER);
    if (constantTimeEqual(cookieToken, headerToken)) return;

    throw new ForbiddenException('Token CSRF invalido ou ausente.');
  }

  private usesCookieSession(request: CookieRequest) {
    return Boolean(
      request.cookies?.access_token || request.cookies?.refresh_token,
    );
  }

  private pathOf(request: CookieRequest) {
    return (
      request.path ?? request.originalUrl?.split('?')[0] ?? request.url ?? ''
    );
  }

  private isSessionBootstrapRoute(request: CookieRequest) {
    const path = this.pathOf(request);

    return (
      path.endsWith('/auth/login') ||
      path.endsWith('/auth/mfa/login/complete') ||
      path.endsWith('/auth/password-reset/request') ||
      path.endsWith('/auth/account-action/complete')
    );
  }
}

function constantTimeEqual(
  left: string | undefined,
  right: string | undefined,
) {
  if (!left || !right) return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}
