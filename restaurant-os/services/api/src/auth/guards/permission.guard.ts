import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from '../auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../decorators/require-permissions.decorator';
import { UsersService } from '../../users/users.service';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly usersService: UsersService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (!request.user?.sub) {
      throw new UnauthorizedException('Usuário não autenticado');
    }

    // O JwtAuthGuard já recarrega o usuário e fixa o contexto autoritativo.
    // O fallback mantém o guard seguro caso seja usado isoladamente por engano.
    const authUser =
      request.authUser ??
      (await this.usersService.findAuthUserById(request.user.sub));

    if (!authUser) {
      throw new UnauthorizedException('Usuário não encontrado');
    }

    if (
      authUser.tenantId !== request.user.tenantId ||
      authUser.branchId !== request.user.branchId ||
      authUser.email.toLowerCase() !== request.user.email.toLowerCase() ||
      authUser.authVersion !== request.user.authVersion
    ) {
      throw new UnauthorizedException('Sessão revogada');
    }

    request.authUser = authUser;

    const hasAllPermissions = requiredPermissions.every((permission) =>
      authUser.permissions.includes(permission),
    );

    if (!hasAllPermissions) {
      throw new ForbiddenException('Permissão insuficiente');
    }

    return true;
  }
}
