import {
  BadRequestException,
  Controller,
  Get,
  Post,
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
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  MercadoPagoLinkError,
  MercadoPagoOAuthService,
} from './mercadopago-oauth.service';

/**
 * As duas metades do vinculo, em controllers de AUTORIDADE DIFERENTE.
 *
 * `POST /payments/accounts/mercadopago/link` exige sessao, permissao de
 * configuracao e segundo fator: e quem manda o lojista para o provedor.
 *
 * `GET /payments/accounts/mercadopago/callback` e PUBLICA, porque quem volta da
 * tela do Mercado Pago nao carrega prova de identidade nossa. O que autentica a
 * volta e o `state` assinado, produzido na primeira metade — ver
 * `mercadopago-oauth-state.ts` para o ataque que ele impede.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments/accounts/mercadopago')
export class MercadoPagoLinkController {
  constructor(
    private readonly oauth: MercadoPagoOAuthService,
    private readonly stepUp: FinancialStepUpPolicy,
  ) {}

  @RequirePermissions('settings.manage')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Cria/reaproveita uma linha PENDING_AUTHORIZATION que nao move dinheiro e nao troca credencial; a autorizacao so vale no callback assinado.',
  })
  @Post('link')
  async link(@CurrentUser() user: JwtPayload) {
    // Segundo fator ANTES de qualquer escrita: ver `payment.account.link` em
    // financial-step-up-policy.service.ts para por que esta acao esta la.
    await this.stepUp.require(user, 'payment.account.link');

    /*
     * SESSAO SEM FILIAL NAO VINCULA CONTA.
     *
     * `branchId` e anulavel no token porque ha sessoes de escopo de conta
     * (super-admin, telas que agregam filiais). Escolher uma filial por elas —
     * "a primeira", "a unica" — colocaria o sistema decidindo PARA ONDE O
     * DINHEIRO VAI a partir de uma heuristica. Recusar e pedir para entrar na
     * filial e a unica resposta em que ninguem adivinha nada.
     */
    if (!user.branchId) {
      throw new BadRequestException({
        code: 'MERCADOPAGO_BRANCH_REQUIRED',
        message:
          'Entre na filial que vai receber os pagamentos para vincular a conta.',
      });
    }

    try {
      return await this.oauth.beginLink({
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.sub,
      });
    } catch (error) {
      if (
        error instanceof MercadoPagoLinkError &&
        error.reason === 'OAUTH_NOT_CONFIGURED'
      ) {
        throw new ServiceUnavailableException({
          code: 'MERCADOPAGO_OAUTH_NOT_CONFIGURED',
          message: error.message,
        });
      }
      throw error;
    }
  }
}

/**
 * A VOLTA. Rota publica autenticada pelo `state`.
 */
@PublicRoute(
  'Retorno do OAuth do Mercado Pago. Quem volta da tela do provedor nao tem ' +
    'sessao nossa; a autenticacao e o `state` assinado com HMAC, emitido na ' +
    'metade autenticada do fluxo e amarrado a uma linha que nos criamos para ' +
    'uma filial em que o operador ja estava logado. Nenhum identificador de ' +
    'filial vindo da URL e aceito.',
)
@NonCookieMutation('provider-callback')
@Controller('payments/accounts/mercadopago')
export class MercadoPagoCallbackController {
  constructor(
    private readonly oauth: MercadoPagoOAuthService,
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
    /*
     * SEMPRE REDIRECIONA, nunca devolve JSON.
     *
     * Do outro lado desta chamada ha um navegador com um lojista dentro, nao um
     * cliente de API. Um corpo JSON de erro seria uma tela branca com chaves na
     * cara dele, no exato momento em que ele acabou de fazer algo que exige
     * confianca. O resultado vai por parametro para a tela de configuracoes, que
     * sabe explicar cada caso.
     */
    const destino = (resultado: string) =>
      `${this.frontendBase()}/settings?mercadopago=${resultado}`;

    if (providerError || !code || !state) {
      res.redirect(302, destino('recusado'));
      return;
    }

    try {
      await this.oauth.completeLink({ code, state });
      res.redirect(302, destino('vinculado'));
    } catch (error) {
      const motivo =
        error instanceof MercadoPagoLinkError ? error.reason : 'ERRO';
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
