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

/**
 * TODA RECUSA DAQUI E DE TRANSPORTE DE SESSAO — NENHUMA E DE AUTORIDADE.
 *
 * O CUSTO MEDIDO, 19/09/2026. O dono removeu o segundo fator, o que apaga os
 * refresh tokens e incrementa `authVersion`. O navegador seguiu com o cookie
 * de sessao, mas o cookie CSRF ficou para tras — e este guard so olha
 * `UNSAFE_METHODS`. A fila da cozinha (GET) continuou pintando na tela, e todo
 * "Marcar pronto" (PATCH) morria em 403. O frontend traduz status 403 para
 * "Voce nao tem permissao para executar esta acao", entao a cozinha parou
 * lendo uma frase sobre CARGO enquanto o defeito era COOKIE. A caca foi para
 * `RolePermission`, e a saida real — sair e entrar de novo — nao estava
 * escrita em lugar nenhum da tela.
 *
 * Um 403 sem `code` nao tem como ser desfeito por quem o recebe: a mesma
 * carcaca serve para "seu cargo nao alcanca isto" (nada a fazer no aparelho) e
 * para "sua sessao ficou velha" (resolve em dois toques). Estas chaves existem
 * para o cliente separar as duas, e o contrato esta preso por
 * `csrf-origin.guard.spec.ts`. NAO troque o status por 401: a fronteira de
 * navegador recusa a REQUISICAO, e 401 faria o interceptor de sessao tentar
 * renovar um token que nunca foi o problema.
 */
export const SESSION_TRANSPORT_REFUSAL_CODES = [
  'ORIGIN_REQUIRED_COOKIE_SESSION',
  'ORIGIN_REQUIRED_UNSIGNED_MUTATION',
  'ORIGIN_NOT_TRUSTED',
  'CROSS_SITE_BLOCKED',
  'CSRF_TOKEN_INVALID',
] as const;

export type SessionTransportRefusalCode =
  (typeof SESSION_TRANSPORT_REFUSAL_CODES)[number];

/** Recusa de transporte: 403 com `code`, nunca uma frase solta. */
function refuseTransport(
  code: SessionTransportRefusalCode,
  message: string,
): never {
  throw new ForbiddenException({ statusCode: 403, code, message });
}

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
        refuseTransport(
          'ORIGIN_REQUIRED_COOKIE_SESSION',
          'Origin obrigatoria para sessao por cookie.',
        );
      }
      // A falta de Origin nao prova que a chamada veio de servidor. Somente
      // uma credencial Bearer explicita ou um handler que declara e valida um
      // callback assinado pode sair da fronteira de navegador. Rotas publicas
      // anonimas (login, reset, pedido/quote) continuam exigindo a origem real.
      if (this.isExplicitNonCookieTransport(context, request)) return;
      refuseTransport(
        'ORIGIN_REQUIRED_UNSIGNED_MUTATION',
        'Origin obrigatoria para mutacao sem transporte assinado.',
      );
    }

    const allowed = this.origins.isAdministrativeOrigin(origin)
      ? true
      : !usesCookieSession &&
        this.origins.isPublicApiPath(this.pathOf(request)) &&
        this.origins.isPublicOrigin(origin);
    if (!allowed) {
      refuseTransport(
        'ORIGIN_NOT_TRUSTED',
        'Origem da requisicao nao autorizada.',
      );
    }

    if (
      usesCookieSession &&
      request.header('sec-fetch-site')?.toLowerCase() === 'cross-site'
    ) {
      refuseTransport(
        'CROSS_SITE_BLOCKED',
        'Contexto cross-site nao autorizado.',
      );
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

    refuseTransport('CSRF_TOKEN_INVALID', 'Token CSRF invalido ou ausente.');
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
