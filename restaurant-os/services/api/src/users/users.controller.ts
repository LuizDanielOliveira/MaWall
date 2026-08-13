import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { requireDirectAccountSession } from '../auth/effective-actor';
import {
  CreateUserDto,
  ResetPasswordDto,
  SetUserRolesDto,
  UpdateUserDto,
} from './dto/user.dto';
import { UsersService } from './users.service';

@RequireTransactionalMutations('user')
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

  /**
   * BLOQUEIA o acesso, que e diferente de desativar.
   *
   * `UserStatus.BLOCKED` existia no schema desde sempre, a tela ja desenhava a
   * pilula "Bloqueado", e NENHUMA rota escrevia esse valor — era promessa que o
   * banco guardava e o sistema nunca cumpria. O dono pediu "liberar, ativar,
   * bloquear"; faltava justamente o terceiro.
   *
   * A DIFERENCA PARA `deactivate` e de intencao, e ela importa na leitura da
   * lista: INACTIVE e administrativo e rotineiro (nao trabalha mais aqui, esta
   * de licenca); BLOCKED e uma suspensao deliberada, normalmente por seguranca.
   * Para o login os dois barram igual — quem nao esta ACTIVE nao entra. O que
   * muda e o que a lista conta a quem olha depois, e isso e metade do valor de
   * uma trilha de auditoria.
   *
   * Voltar de BLOCKED usa a mesma rota de ativar: reduzir acesso deve ser
   * barato, devolver acesso deve ser deliberado.
   */
  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id/block')
  block(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.usersService.setStatus(user, id, UserStatus.BLOCKED);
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

  /**
   * DERRUBA AS SESSOES sem desativar a conta.
   *
   * Desativar ja derrubava tudo — mas desativar tira a pessoa do ar. Faltava o
   * gesto do meio, que e o mais comum na vida real: o celular do garcom sumiu, o
   * gerente esqueceu a conta aberta no computador do salao, alguem emprestou o
   * login. Nesses casos o dono quer cortar as sessoes AGORA e deixar a pessoa
   * entrar de novo com a mesma senha, sem virar um incidente de RH.
   *
   * Nao exige step-up: e uma acao RESTRITIVA. Exigir segundo fator para reduzir
   * acesso e o tipo de atrito que faz o dono desistir e simplesmente nao cortar.
   */
  @RequirePermissions('user.manage')
  @Post(':id/revoke-sessions')
  @HttpCode(HttpStatus.OK)
  revokeSessions(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    requireDirectAccountSession(user);
    return this.usersService.revokeSessions(user, id);
  }
}
