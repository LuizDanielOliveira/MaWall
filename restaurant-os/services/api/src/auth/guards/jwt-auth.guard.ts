import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AuditActorContextService } from '../../audit/audit-actor-context.service';
import { TenantContextService } from '../../database/tenant-context.service';
import { UsersService } from '../../users/users.service';
import { AuthService } from '../auth.service';
import {
  isSupportSessionPayload,
  type AuthenticatedRequest,
  type JwtPayload,
} from '../auth.types';
import { PUBLIC_ROUTE_KEY } from '../decorators/public-route.decorator';

/**
 * Marca que esta requisição já passou pelo guard. Este guard roda como
 * `APP_GUARD` global E continua declarado em `@UseGuards` na maioria dos
 * controllers — os dois são desejáveis (o global fecha o default, o explícito
 * documenta a intenção no ponto de uso), mas sem esta marca ele executaria
 * `findAuthUserById` DUAS vezes por requisição em ~356 rotas, desfazendo a
 * redução de 5 statements para 1.
 *
 * É um `Symbol` e não uma string para que nada vindo do cliente possa colidir
 * com a chave e forjar uma requisição "já autenticada".
 */
const RESOLVED = Symbol('jwtAuthGuard.resolved');

type ResolvedRequest = AuthenticatedRequest & { [RESOLVED]?: true };

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
    private readonly tenantContext: TenantContextService,
    private readonly authService: AuthService,
    private readonly auditActorContext: AuditActorContextService,
    private readonly reflector?: Reflector,
  ) {}

  async canActivate(context: ExecutionContext) {
    // Contexto não-HTTP (WebSocket) não passa por aqui: o RealtimeGateway
    // autentica no `handleConnection` — verifica o token, recarrega o usuário
    // pelo banco, compara o contexto de segurança e derruba a conexão quando
    // não confere — e cada `@SubscribeMessage` reexamina `client.data.user` e
    // a permissão. Rodar este guard ali quebraria o realtime sem ganho:
    // `switchToHttp()` não devolve requisição num contexto de socket.
    if (typeof context.getType === 'function' && context.getType() !== 'http') {
      return true;
    }

    if (this.isPublicRoute(context)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<ResolvedRequest>();

    if (request?.[RESOLVED]) {
      // Já resolvido nesta mesma requisição pelo guard global; o resultado
      // (user, authUser, tenant vinculado) continua válido.
      return true;
    }

    const token: string | null = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException('Token ausente');
    }

    let payload: JwtPayload;

    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Token inválido');
    }

    if (!this.hasValidSecurityClaims(payload)) {
      throw new UnauthorizedException('Token inválido');
    }

    const supportSession = isSupportSessionPayload(payload) ? payload : null;

    // O JWT identifica a sessão, mas o banco é a autoridade para status,
    // tenant, filial, e-mail, cargos e permissões. Isso revoga imediatamente
    // usuários desativados e impede usar contexto antigo após uma transferência.
    const authUser = await this.usersService.findAuthUserById(payload.sub);

    if (!authUser || !this.matchesCurrentSecurityContext(payload, authUser)) {
      throw new UnauthorizedException('Sessão revogada');
    }

    if (supportSession) {
      // Primeiro o banco provou tenant+filial atuais e que coincidem com o
      // token. Só então o journal tenant-scoped pode usar esses claims; assim
      // nem uma sessão antiga escolhe a coorte do canário antes da autoridade.
      await this.authService.assertSupportSessionActive(supportSession);
      if (!this.isSupportReadOnlyRequest(request)) {
        throw new ForbiddenException({
          code: 'SUPPORT_SESSION_READ_ONLY',
          message: 'A sessão de suporte permite apenas leitura.',
        });
      }
    }

    const authenticatedRequest = request as AuthenticatedRequest;
    authenticatedRequest.user = payload;
    authenticatedRequest.authUser = authUser;
    Object.defineProperty(authenticatedRequest, RESOLVED, {
      value: true,
      enumerable: false,
      configurable: true,
    });

    if (supportSession) {
      this.auditActorContext.bindSupportSession({
        sessionId: supportSession.supportSessionId,
        actorUserId: supportSession.act.sub,
        subjectUserId: supportSession.sub,
      });
    }

    // Liga o enforcement runtime de isolamento (tenant-guard do Prisma) ao
    // tenant autenticado desta requisição.
    this.tenantContext.bindAuthenticatedTenant(
      authUser.tenantId,
      authUser.branchId,
    );

    return true;
  }

  /**
   * Uma rota só escapa do JWT se ALGUÉM a declarou pública por escrito.
   * Sem `Reflector` (guard instanciado à mão) a resposta é "não é pública":
   * na dúvida, exigir credencial.
   */
  private isPublicRoute(context: ExecutionContext) {
    if (!this.reflector) {
      return false;
    }

    const reason = this.reflector.getAllAndOverride<string>(PUBLIC_ROUTE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    return typeof reason === 'string' && reason.length > 0;
  }

  private hasValidSecurityClaims(payload: JwtPayload) {
    const hasSupportMarker =
      payload.act !== undefined ||
      payload.sessionKind !== undefined ||
      payload.supportSessionId !== undefined ||
      payload.supportTicketId !== undefined ||
      payload.supportScope !== undefined;

    return (
      typeof payload?.sub === 'string' &&
      payload.sub.length > 0 &&
      typeof payload.tenantId === 'string' &&
      payload.tenantId.length > 0 &&
      (payload.branchId === null || typeof payload.branchId === 'string') &&
      typeof payload.email === 'string' &&
      payload.email.length > 0 &&
      typeof payload.authVersion === 'number' &&
      Number.isInteger(payload.authVersion) &&
      payload.authVersion > 0 &&
      (!hasSupportMarker || isSupportSessionPayload(payload))
    );
  }

  private isSupportReadOnlyRequest(request: Request) {
    const method = request.method?.toUpperCase();
    if (!method || !new Set(['GET', 'HEAD', 'OPTIONS']).has(method)) {
      return false;
    }

    const path =
      request.path ??
      request.originalUrl?.split('?')[0] ??
      request.url?.split('?')[0] ??
      '';
    // Handshakes e multiplexadores não podem transformar um GET inicialmente
    // seguro em canal mutável depois da autorização do guard.
    return !/(?:^|\/)(?:graphql|batch|bulk|socket\.io|realtime)(?:\/|$)/i.test(
      path,
    );
  }

  private matchesCurrentSecurityContext(
    payload: JwtPayload,
    authUser: {
      id: string;
      tenantId: string;
      branchId: string | null;
      email: string;
      authVersion: number;
    },
  ) {
    return (
      payload.sub === authUser.id &&
      payload.tenantId === authUser.tenantId &&
      payload.branchId === authUser.branchId &&
      payload.email.toLowerCase() === authUser.email.toLowerCase() &&
      payload.authVersion === authUser.authVersion
    );
  }

  private extractTokenFromHeader(request: Request): string | null {
    // Preferência: cookie httpOnly (não acessível a JS, mitiga XSS).
    const cookieToken: unknown = (
      request as Request & { cookies?: Record<string, unknown> }
    ).cookies?.access_token;

    if (typeof cookieToken === 'string' && cookieToken.length > 0) {
      return cookieToken;
    }

    // Fallback: Authorization Bearer (ferramentas/integrações/testes).
    const authorization = request.headers.authorization;

    if (!authorization) {
      return null;
    }

    const [type, token] = authorization.split(' ');

    return type === 'Bearer' ? token : null;
  }
}
