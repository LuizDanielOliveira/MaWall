import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PlatformPersonalDataRead } from '../audit/platform-personal-data-read.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { SetPlatformPasswordDto } from '../auth/dto/platform-password.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  ProvisionTenantDto,
  RollbackProvisionDto,
} from './dto/provision-tenant.dto';
import { TenantLifecycleDto } from './dto/tenant-lifecycle.dto';
import { TenantLifecycleService } from './tenant-lifecycle.service';
import { TenantsService } from './tenants.service';

/** Área da plataforma: só super-admins (SUPER_ADMIN_EMAILS) criam/listam contas. */
@RequireTransactionalMutations('platform')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly tenantsService: TenantsService,
    private readonly lifecycle: TenantLifecycleService,
  ) {}

  @Get('tenants')
  list() {
    return this.tenantsService.listAll();
  }

  /** Relatório geral da plataforma (contagens agregadas de todos os clientes). */
  @Get('overview')
  overview() {
    return this.tenantsService.platformOverview();
  }

  /**
   * Drill-down: detalhes de um cliente (usuários, filiais, stats).
   *
   * A leitura mais sensível de todo o `/platform`: devolve NOME, E-MAIL,
   * situação, cargo e data de cadastro de cada funcionário do cliente. Até
   * 30/08/2026 ela não deixava linha nenhuma — o que protege o dono não é
   * limitar o acesso dele à própria plataforma, é poder provar depois o que
   * foi acessado. Agora deixa, e a declaração abaixo é a finalidade que
   * responde "por quê?" meses depois.
   */
  @PlatformPersonalDataRead({
    purpose:
      'Atendimento ao cliente e operacao da conta: conferir quem tem acesso, com que cargo e em que situacao, antes de redefinir credencial, trocar e-mail de login ou descer um degrau do encerramento.',
    subjectTenantPath: 'id',
    records: [
      'user.name',
      'user.email',
      'user.status',
      'user.roles',
      'user.createdAt',
    ],
  })
  @Get('tenants/:id')
  tenant(@Param('id') id: string) {
    return this.tenantsService.tenantDetail(id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'O provisionamento possui journal proprio e retorna link de ativacao one-time que nao pode ir ao receipt comum.',
  })
  @Post('tenants')
  provision(@Body() dto: ProvisionTenantDto, @CurrentUser() user: JwtPayload) {
    return this.tenantsService.provision(dto, user.email);
  }

  /**
   * Journal do run de onboarding: etapas com timestamps e ator.
   *
   * Carrega `ownerEmail` — o e-mail de login do dono do restaurante — e o
   * journal inteiro do provisionamento. É dado pessoal de uma pessoa
   * identificada, e por isso entra no mesmo registro da gaveta do cliente.
   */
  @PlatformPersonalDataRead({
    purpose:
      'Conferir o journal de um provisionamento antes de reemitir o convite ou reverter o run: em que etapa parou, quem executou e para qual e-mail o convite do dono foi emitido.',
    subjectTenantPath: 'tenantId',
    records: ['provisionAttempt.ownerEmail', 'provisionAttempt.journal'],
  })
  @Get('provision-runs/:onboardingRunId')
  provisionRun(@Param('onboardingRunId') onboardingRunId: string) {
    return this.tenantsService.provisionRun(onboardingRunId);
  }

  /** Rollback de um provisionamento nunca ativado (fail-closed, auditado). */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('provision-runs/:onboardingRunId/rollback')
  rollbackProvision(
    @Param('onboardingRunId') onboardingRunId: string,
    @Body() dto: RollbackProvisionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.tenantsService.rollbackProvision(
      onboardingRunId,
      user.email,
      dto?.reason,
    );
  }

  /** Redefine a senha de um usuário de qualquer cliente. Auditado. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A resposta contem link com token de redefinicao one-time e exige replay especializado sem persistir o token.',
  })
  @Post('users/:id/password-reset-link')
  resetPasswordLink(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.tenantsService.platformResetPasswordLink(user.email, id);
  }

  /**
   * Define a senha de um usuário de qualquer cliente, NA HORA.
   *
   * A irmã por tenant existe desde sempre (`PATCH /users/:id/password`, com
   * `user.manage` + step-up); ela é presa ao tenant do ator, e o super-admin
   * não pertence ao tenant do cliente. Sem esta rota, entregar a primeira
   * credencial de uma conta recém-provisionada exigia emitir um link e
   * carregá-lo até um navegador, conta por conta.
   *
   * O teto é 5/min — e não 20 como o link ao lado — porque emitir um link é
   * oferecer um caminho ao titular, e isto aqui é TROCAR a credencial dele. O
   * titular é sempre avisado por e-mail, com um link de volta.
   *
   * `SkipHttpIdempotency` pelo mesmo motivo de toda mutação de credencial no
   * projeto (`POST /auth/account-action/complete`, `POST /auth/login`): o
   * recibo HTTP congelaria a resposta de uma operação cujo efeito o operador
   * pode legitimamente querer repetir (ele errou a senha que digitou), e o
   * handler paga um KDF de centenas de milissegundos que não pode acontecer
   * dentro da transação que o interceptor abriria.
   */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Mutacao de credencial: o KDF nao pode rodar dentro da transacao do interceptor e repetir a operacao com outra senha e um caminho legitimo de correcao, nao um replay a ser congelado.',
  })
  @Post('users/:id/password')
  setPassword(
    @Param('id') id: string,
    @Body() dto: SetPlatformPasswordDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.tenantsService.platformSetPassword(user.email, id, dto);
  }

  /*
   * ================================================================
   * A ESCADA DO ENCERRAMENTO
   * ================================================================
   *
   * Quatro degraus, gravidade crescente e reversibilidade decrescente. A
   * doutrina inteira — o que cada um faz, por que o quarto nao existe, e por
   * que caixa aberto recusa — mora em `TenantLifecycleService`.
   *
   * Todo degrau: `SuperAdminGuard` (da classe) + `StepUpGuard` (segundo fator)
   * + confirmacao derivada do proprio cliente + motivo escrito + limite de
   * tentativas. O recibo de idempotencia vem do
   * `@RequireTransactionalMutations('platform')` da classe — dois cliques
   * devolvem a MESMA resposta em vez de aplicarem dois degraus.
   */

  /**
   * O que aconteceria, antes de acontecer: caixas abertos, atendimentos em
   * curso, bloqueios legais, a confirmacao exata de cada degrau, o aviso que a
   * tela deve mostrar, o que a anonimizacao NAO apaga e por que o botao
   * "excluir" nao existe.
   */
  @Get('tenants/:id/lifecycle')
  lifecyclePreview(@Param('id') id: string) {
    return this.lifecycle.preview(id);
  }

  /** Degrau 1: tranca a porta. Nada e apagado; volta com um clique. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('tenants/:id/lifecycle/suspend')
  suspendTenant(
    @Param('id') id: string,
    @Body() dto: TenantLifecycleDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.lifecycle.suspend({
      tenantId: id,
      actorEmail: user.email,
      actorUserId: user.sub,
      confirmation: dto.confirmation,
      reason: dto.reason,
      force: dto.force,
    });
  }

  /** A volta do degrau 1 (e do 2, sem ressuscitar a cobranca). */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('tenants/:id/lifecycle/resume')
  resumeTenant(
    @Param('id') id: string,
    @Body() dto: TenantLifecycleDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.lifecycle.resume({
      tenantId: id,
      actorEmail: user.email,
      actorUserId: user.sub,
      confirmation: dto.confirmation,
      reason: dto.reason,
    });
  }

  /** Degrau 2: encerra o contrato e para a cobranca. Historico intacto. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('tenants/:id/lifecycle/deactivate')
  deactivateTenant(
    @Param('id') id: string,
    @Body() dto: TenantLifecycleDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.lifecycle.deactivate({
      tenantId: id,
      actorEmail: user.email,
      actorUserId: user.sub,
      confirmation: dto.confirmation,
      reason: dto.reason,
    });
  }

  /**
   * Degrau 3: elimina o dado PESSOAL e preserva o fiscal. IRREVERSIVEL.
   *
   * Limite mais apertado que os outros de proposito: nao existe caso de uso
   * legitimo que anonimize cinco contas por minuto, e existe um caso ilegitimo
   * que sim.
   */
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('tenants/:id/lifecycle/anonymize')
  anonymizeTenant(
    @Param('id') id: string,
    @Body() dto: TenantLifecycleDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.lifecycle.anonymize({
      tenantId: id,
      actorEmail: user.email,
      actorUserId: user.sub,
      confirmation: dto.confirmation,
      reason: dto.reason,
    });
  }

  /** Troca o e-mail (login) de um usuário de qualquer cliente. Auditado. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Patch('users/:id/email')
  updateEmail(
    @Param('id') id: string,
    @Body() dto: { email?: string },
    @CurrentUser() user: JwtPayload,
  ) {
    return this.tenantsService.platformUpdateEmail(
      user.email,
      id,
      String(dto?.email ?? ''),
    );
  }
}
