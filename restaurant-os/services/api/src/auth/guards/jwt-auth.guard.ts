import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { TenantContextService } from '../../database/tenant-context.service';
import { UsersService } from '../../users/users.service';
import type { AuthenticatedRequest, JwtPayload } from '../auth.types';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request: Request = context.switchToHttp().getRequest<Request>();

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

    // O JWT identifica a sessão, mas o banco é a autoridade para status,
    // tenant, filial, e-mail, cargos e permissões. Isso revoga imediatamente
    // usuários desativados e impede usar contexto antigo após uma transferência.
    const authUser = await this.usersService.findAuthUserById(payload.sub);

    if (!authUser || !this.matchesCurrentSecurityContext(payload, authUser)) {
      throw new UnauthorizedException('Sessão revogada');
    }

    const authenticatedRequest = request as AuthenticatedRequest;
    authenticatedRequest.user = payload;
    authenticatedRequest.authUser = authUser;

    // Liga o enforcement runtime de isolamento (tenant-guard do Prisma) ao
    // tenant autenticado desta requisição.
    this.tenantContext.bindTenant(authUser.tenantId);

    return true;
  }

  private hasValidSecurityClaims(payload: JwtPayload) {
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
      payload.authVersion > 0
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
