import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import type { JwtPayload } from '../auth/auth.types';
import { UsersService } from './users.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @RequirePermissions('system.access')
  @Get('me')
  me(@CurrentUser() user: JwtPayload) {
    return this.usersService.findAuthUserById(user.sub);
  }

  @RequirePermissions('user.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.usersService.findByTenant(user.tenantId);
  }
}