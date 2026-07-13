import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import type { JwtPayload } from '../auth/auth.types';
import {
  CreateUserDto,
  ResetPasswordDto,
  SetUserRolesDto,
  UpdateUserDto,
} from './dto/user.dto';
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

  @RequirePermissions('user.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.usersService.findOneDetail(user.tenantId, id);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateUserDto) {
    return this.usersService.create(user, dto);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.usersService.update(user, id, dto);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id/activate')
  activate(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.usersService.setStatus(user, id, UserStatus.ACTIVE);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id/deactivate')
  deactivate(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.usersService.setStatus(user, id, UserStatus.INACTIVE);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id/password')
  resetPassword(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
  ) {
    return this.usersService.setPassword(user, id, dto);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Put(':id/roles')
  setRoles(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SetUserRolesDto,
  ) {
    return this.usersService.setRoles(user, id, dto);
  }
}
