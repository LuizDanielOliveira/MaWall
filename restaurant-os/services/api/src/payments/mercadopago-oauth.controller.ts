import {
  ConflictException,
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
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
import { safeErrorDescriptor } from '../observability/safe-log';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { NonCookieMutation } from '../auth/decorators/csrf-transport.decorator';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  MercadoPagoLinkError,
  MercadoPagoOAuthService,
  type MercadoPagoAccountStatus,
} from './mercadopago-oauth.service';
import { UnlinkMercadoPagoDto } from './dto/unlink-mercadopago.dto';
import { LinkMercadoPagoDto } from './dto/link-mercadopago.dto';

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
  async link(
    @CurrentUser() user: JwtPayload,
    @Body() body: LinkMercadoPagoDto = {},
  ) {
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
        environment: body.environment ?? 'production',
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
      if (
        error instanceof MercadoPagoLinkError &&
        error.reason === 'ACCOUNT_SUSPENDED'
      ) {
        throw new ConflictException({
          code: 'MERCADOPAGO_ACCOUNT_SUSPENDED',
          message: error.message,
        });
      }
      throw error;
    }
  }

  /**
   * O QUE A TELA LE ANTES DE DESENHAR O BOTAO.
   *
   * Somente `settings.view`, e sem segundo fator: perguntar "esta filial ja
   * recebe?" nao muda nada e exigir MFA para uma leitura treinaria o lojista a
   * digitar codigo por reflexo — que e como se ensina alguem a ser phishado.
   * O segundo fator fica onde ele importa: em `link` e em `unlink`.
   */
  @RequirePermissions('settings.view')
  @Get()
  async status(
    @CurrentUser() user: JwtPayload,
  ): Promise<MercadoPagoAccountStatus> {
    /*
     * SESSAO DE ESCOPO DE CONTA NAO RECEBE UM ESTADO INVENTADO.
     *
     * Aqui a recusa de `link` viraria erro numa tela que so queria se desenhar.
     * O caminho honesto e um estado proprio: a tela mostra "entre na filial",
     * que e a acao real, em vez de "nunca vinculou", que seria falso para uma
     * conta cujas filiais estao todas vinculadas.
     */
    if (!user.branchId) {
      return {
        configured: this.oauth.configured(),
        linked: false,
        cardReady: false,
        state: 'NEVER_LINKED',
        accountPublicId: null,
        accountRef: null,
        environment: null,
        displayName: null,
        authorizedAt: null,
        expiresAt: null,
        revokedAt: null,
        lastErrorCode: 'BRANCH_REQUIRED',
        renewalDueInDays: null,
        storefront: null,
      };
    }

    return this.oauth.status({
      tenantId: user.tenantId,
      branchId: user.branchId,
    });
  }

  /**
   * DESVINCULAR EXIGE O MESMO SEGUNDO FATOR QUE VINCULAR.
   *
   * A simetria e o ponto. Desvincular nao move dinheiro para lugar nenhum, mas
   * PARA a cobranca da filial inteira — e uma loja que nao consegue cobrar num
   * sabado a noite e um prejuizo tao real quanto uma venda creditada errado.
   * Quem tem a sessao mas nao a pessoa nao pode fazer nem uma coisa nem outra.
   */
  @RequirePermissions('settings.manage')
  /*
   * RECIBO OBRIGATORIO, e `http` porque o handler NAO toca a rede.
   *
   * Desvincular so escreve na nossa linha — o token do lojista continua valido
   * no lado do Mercado Pago ate ele revogar no painel dele, que e o desenho
   * correto: nao somos nos que decidimos o que a conta DELE autoriza. Como nao
   * ha chamada externa, o interceptor pode ser dono da unidade de trabalho sem
   * segurar conexao de banco esperando um terceiro.
   *
   * O recibo importa aqui pelo replay, e nao pelo duplo clique: a resposta e o
   * estado do vinculo, e sem recibo uma retentativa da rede devolveria um
   * retrato colhido depois — potencialmente ja com o lojista tendo revinculado.
   */
  @RequireIdempotency({
    scope: 'payment.account.unlink',
    execution: 'http',
  })
  @Post('unlink')
  async unlink(
    @CurrentUser() user: JwtPayload,
    @Body() body: UnlinkMercadoPagoDto,
  ): Promise<MercadoPagoAccountStatus> {
    await this.stepUp.require(user, 'payment.account.link');

    if (!user.branchId) {
      throw new BadRequestException({
        code: 'MERCADOPAGO_BRANCH_REQUIRED',
        message:
          'Entre na filial que vai deixar de receber para desvincular a conta.',
      });
    }

    await this.oauth.revoke({
      tenantId: user.tenantId,
      branchId: user.branchId,
      /*
       * O motivo do OPERADOR, marcado como tal.
       *
       * `lastErrorCode` recebe tambem os codigos que o provedor devolve, e a
       * tela precisa distinguir "o Mercado Pago recusou" de "alguem daqui
       * desligou". Sem o prefixo, um desligamento deliberado apareceria para o
       * proximo leitor como uma falha de integracao.
       */
      reason: `OPERATOR:${body.reason ?? 'SEM_MOTIVO'}`,
    });

    return this.oauth.status({
      tenantId: user.tenantId,
      branchId: user.branchId,
    });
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
  private readonly logger = new Logger(MercadoPagoCallbackController.name);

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
    /*
     * `/app/settings`, e NAO `/settings`.
     *
     * O painel e uma SPA cujo roteador so reconhece caminhos que comecam em
     * `app` (`parseDashboardRoute`): `/settings` devolve `null`, e o lojista
     * que autorizava no Mercado Pago voltava para a tela inicial, sem
     * mensagem nenhuma sobre o que acabara de acontecer com a conta bancaria
     * dele. O parametro sobrevive ao `replaceState` do painel porque ele so
     * troca a URL quando o CAMINHO difere — e aqui ele ja e o final.
     */
    const destino = (resultado: string) =>
      `${this.frontendBase()}/app/settings?mercadopago=${resultado}`;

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
      /*
       * O DESFECHO INESPERADO PRECISA DEIXAR RASTRO — e ate 26/08/2026 nao
       * deixava.
       *
       * `MercadoPagoLinkError` e recusa PREVISTA: o proprio codigo do redirect
       * ja conta o que houve, e a tela sabe traduzir. Qualquer outra excecao e
       * outra coisa — um defeito nosso — e virava `?mercadopago=erro` sem uma
       * linha de log em lugar nenhum. Foi assim que o vinculo ficou impossivel
       * de concluir por horas: `TenantScopeRequiredError` era engolido aqui, e
       * do lado de fora so restava a palavra "erro".
       *
       * So o ramo inesperado loga, e em `error`: a recusa prevista acontece o
       * tempo todo (state expirado e rotina) e encheria o log de ruido ate
       * ninguem mais olhar.
       */
      if (!(error instanceof MercadoPagoLinkError)) {
        this.logger.error(
          JSON.stringify({
            event: 'mercadopago_oauth_callback_failed',
            ...safeErrorDescriptor(error),
          }),
        );
      }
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
