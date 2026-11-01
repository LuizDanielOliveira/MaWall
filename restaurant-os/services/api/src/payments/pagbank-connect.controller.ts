import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Logger,
  Optional,
  Post,
  Put,
  Query,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { safeErrorDescriptor } from '../observability/safe-log';
import {
  ONLINE_PAYMENT_ROUTER,
  type OnlinePaymentRouter,
} from './online-payment-router';
import {
  OnlineRailSelectionDto,
  PagBankIdentityDto,
  UnlinkPagBankDto,
} from './dto/pagbank-account.dto';
import {
  PagBankConnectService,
  PagBankLinkError,
  type OnlineRailSelection,
  type PagBankAccountStatus,
} from './pagbank-connect.service';

function exigirFilial(user: JwtPayload): string {
  if (!user.branchId) {
    throw new BadRequestException({
      code: 'PAGBANK_BRANCH_REQUIRED',
      message: 'Entre na filial que vai receber os pagamentos.',
    });
  }
  return user.branchId;
}

/** Traduz a recusa tipada do vinculo em resposta HTTP com `code` legivel. */
function traduzir(error: unknown): never {
  if (error instanceof PagBankLinkError) {
    const corpo = { code: `PAGBANK_${error.reason}`, message: error.message };
    if (error.reason === 'CONNECT_NOT_CONFIGURED') {
      throw new ServiceUnavailableException(corpo);
    }
    if (error.reason === 'IDENTITY_INVALID')
      throw new BadRequestException(corpo);
    throw new ConflictException(corpo);
  }
  throw error;
}

/** A escolha da filial e quem cobra de fato agora (ver `efetivo`). */
export type OnlineRailRouting = OnlineRailSelection & {
  effective: OnlineRailSelection;
};

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments/accounts')
export class PagBankLinkController {
  constructor(
    private readonly connect: PagBankConnectService,
    private readonly stepUp: FinancialStepUpPolicy,
    @Optional()
    @Inject(ONLINE_PAYMENT_ROUTER)
    private readonly router?: OnlinePaymentRouter,
  ) {}

  /**
   * A tela mostra a escolha E quem cobra: com so uma conta conectada, a outra
   * escolhida nao cobra, e dizer "Mercado Pago" com o PagBank recebendo seria
   * mentir sobre para onde vai o dinheiro.
   */
  private async comEfetivo(
    scope: { tenantId: string; branchId: string },
    escolha: OnlineRailSelection,
  ): Promise<OnlineRailRouting> {
    if (!this.router) return { ...escolha, effective: escolha };
    const [pix, card] = await Promise.all([
      this.router.efetivo(scope, 'pix'),
      this.router.efetivo(scope, 'card'),
    ]);
    return {
      ...escolha,
      effective: {
        pix: pix as OnlineRailSelection['pix'],
        card: card as OnlineRailSelection['card'],
      },
    };
  }

  @RequirePermissions('settings.manage')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Cria/reaproveita uma linha PENDING_AUTHORIZATION que nao move dinheiro e nao troca credencial; a autorizacao so vale no callback assinado.',
  })
  @Post('pagbank/link')
  async link(@CurrentUser() user: JwtPayload) {
    await this.stepUp.require(user, 'payment.account.link');
    try {
      return await this.connect.beginLink({
        tenantId: user.tenantId,
        branchId: exigirFilial(user),
        userId: user.sub,
      });
    } catch (error) {
      traduzir(error);
    }
  }

  @RequirePermissions('settings.view')
  @Get('pagbank')
  async status(@CurrentUser() user: JwtPayload): Promise<PagBankAccountStatus> {
    return this.connect.status({
      tenantId: user.tenantId,
      branchId: exigirFilial(user),
    });
  }

  @RequirePermissions('settings.manage')
  @RequireIdempotency({
    scope: 'payment.account.pagbank.unlink',
    execution: 'http',
  })
  @Post('pagbank/unlink')
  async unlink(
    @CurrentUser() user: JwtPayload,
    @Body() body: UnlinkPagBankDto,
  ): Promise<PagBankAccountStatus> {
    await this.stepUp.require(user, 'payment.account.link');
    const branchId = exigirFilial(user);
    await this.connect.revoke({
      tenantId: user.tenantId,
      branchId,
      reason: `OPERATOR:${body.reason ?? 'SEM_MOTIVO'}`,
    });
    return this.connect.status({ tenantId: user.tenantId, branchId });
  }

  @RequirePermissions('settings.manage')
  @RequireIdempotency({
    scope: 'payment.account.pagbank.identity',
    execution: 'http',
  })
  @Put('pagbank/identity')
  async identity(
    @CurrentUser() user: JwtPayload,
    @Body() body: PagBankIdentityDto,
  ): Promise<PagBankAccountStatus> {
    await this.stepUp.require(user, 'payment.account.link');
    const branchId = exigirFilial(user);
    try {
      await this.connect.saveIdentity(
        { tenantId: user.tenantId, branchId },
        { email: body.email, taxId: body.taxId },
      );
    } catch (error) {
      traduzir(error);
    }
    return this.connect.status({ tenantId: user.tenantId, branchId });
  }

  @RequirePermissions('settings.view')
  @Get('routing')
  async routing(@CurrentUser() user: JwtPayload): Promise<OnlineRailRouting> {
    const scope = { tenantId: user.tenantId, branchId: exigirFilial(user) };
    return this.comEfetivo(scope, await this.connect.selection(scope));
  }

  @RequirePermissions('settings.manage')
  @RequireIdempotency({
    scope: 'payment.account.routing',
    execution: 'http',
  })
  @Put('routing')
  async saveRouting(
    @CurrentUser() user: JwtPayload,
    @Body() body: OnlineRailSelectionDto,
  ): Promise<OnlineRailRouting> {
    await this.stepUp.require(user, 'payment.account.link');
    const scope = { tenantId: user.tenantId, branchId: exigirFilial(user) };
    try {
      return await this.comEfetivo(
        scope,
        await this.connect.saveSelection(scope, {
          pix: body.pix,
          card: body.card,
        }),
      );
    } catch (error) {
      traduzir(error);
    }
  }
}

@PublicRoute(
  'Retorno do PagBank Connect. Quem volta da tela do provedor nao tem sessao ' +
    'nossa; a autenticacao e o `state` assinado com HMAC sobre a versao de uma ' +
    'linha que nos criamos para a filial em que o operador ja estava logado. ' +
    'Nenhum identificador de filial vindo da URL e aceito.',
)
@NonCookieMutation('provider-callback')
@Controller('payments/accounts/pagbank')
export class PagBankCallbackController {
  private readonly logger = new Logger(PagBankCallbackController.name);

  constructor(
    private readonly connect: PagBankConnectService,
    private readonly config: ConfigService,
  ) {}

  @ApiExcludeEndpoint()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('callback')
  async callback(
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') providerError?: string,
  ): Promise<void> {
    const destino = (resultado: string) =>
      `${this.frontendBase()}/app/settings?pagbank=${resultado}`;
    if (providerError || !code || !state) {
      res.redirect(302, destino('recusado'));
      return;
    }
    try {
      await this.connect.completeLink({ code, state });
      res.redirect(302, destino('vinculado'));
    } catch (error) {
      if (!(error instanceof PagBankLinkError)) {
        this.logger.error(
          JSON.stringify({
            event: 'pagbank_connect_callback_failed',
            ...safeErrorDescriptor(error),
          }),
        );
      }
      const motivo = error instanceof PagBankLinkError ? error.reason : 'ERRO';
      res.redirect(302, destino(motivo.toLowerCase()));
    }
  }

  private frontendBase(): string {
    return (this.config.get<string>('FRONTEND_URL', '') || '').replace(
      /\/+$/,
      '',
    );
  }
}
