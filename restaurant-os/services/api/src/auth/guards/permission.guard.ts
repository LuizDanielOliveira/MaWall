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

    const authUser = await this.usersService.findAuthUserById(request.user.sub);

    if (!authUser) {
      throw new UnauthorizedException('Usuário não encontrado');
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
