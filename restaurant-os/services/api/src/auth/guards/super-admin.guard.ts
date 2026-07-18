import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContextService } from '../../database/tenant-context.service';
import type { AuthenticatedRequest } from '../auth.types';
import { isSuperAdminEmail } from '../super-admin';

/**
 * Libera apenas e-mails listados em SUPER_ADMIN_EMAILS. Usar SEMPRE depois do
 * JwtAuthGuard (que popula request.user a partir do token assinado).
 */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly tenantContext: TenantContextService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    // Nunca autorizar pela cópia do e-mail contida no JWT. O JwtAuthGuard
    // recarrega a conta ativa e popula authUser com a identidade corrente.
    const email = request.authUser?.email;

    if (!email) {
      throw new UnauthorizedException('Usuário não autenticado');
    }

    if (
      !isSuperAdminEmail(
        email,
        this.configService.get<string>('SUPER_ADMIN_EMAILS'),
      )
    ) {
      throw new ForbiddenException(
        'Acesso restrito ao super-admin da plataforma',
      );
    }

    // Rotas de plataforma operam cross-tenant por definição (e são auditadas);
    // sem isto o tenant-guard do Prisma bloquearia o próprio super-admin.
    this.tenantContext.elevateToPlatform();

    return true;
  }
}
