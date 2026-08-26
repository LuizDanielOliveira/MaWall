/**
 * RESOLUCAO DA MAQUININHA — a credencial da filial, e SO ela.
 *
 * Irmao de `MercadoPagoCardRegistry`, com uma diferenca deliberada que vale
 * escrever antes de qualquer codigo: este registry NAO exige que exista uma
 * maquininha pareada.
 *
 * A simetria diria que sim — o registry de cartao recusa sem chave publica, o
 * de Pix recusa sem conta —, e seguir a simetria aqui criaria um impasse de
 * inicializacao: parear a primeira maquininha exige PERGUNTAR ao provedor quais
 * aparelhos existem, e para perguntar e preciso um provedor, e o provedor
 * exigiria uma maquininha ja pareada. A filial nunca sairia do zero.
 *
 * Entao a divisao e esta: o registry responde "consigo falar com o provedor
 * desta filial?", e quem pergunta "para qual aparelho mando esta cobranca?" e o
 * servico, que le a linha ativa de `PaymentTerminal` e recusa com
 * `NO_TERMINAL_PAIRED`. Duas perguntas, dois donos.
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  INTEGRATION_HTTP_TRANSPORT,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  pointUnavailable,
  type PointScope,
  type PointTerminalProvider,
  type PointTerminalRegistry,
} from './point-terminal.port';
import { MercadoPagoPointClient } from './mercadopago-point.client';
import type { MercadoPagoCredential } from './mercadopago.client';
import {
  MERCADOPAGO_PROVIDER,
  MERCADOPAGO_TOKEN_REFRESHER,
  MercadoPagoAccountError,
  ambienteDoToken,
  resolverContaDoMercadoPago,
  type MercadoPagoTokenRefresher,
} from './mercadopago-provider.registry';

@Injectable()
export class MercadoPagoPointRegistry implements PointTerminalRegistry {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretResolverService,
    private readonly config: ConfigService,
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly http: IntegrationHttpTransport,
    @Optional()
    @Inject(MERCADOPAGO_TOKEN_REFRESHER)
    private readonly refresher?: MercadoPagoTokenRefresher,
  ) {}

  async for(scope: PointScope): Promise<PointTerminalProvider> {
    let conta;
    try {
      conta = await resolverContaDoMercadoPago(
        {
          prisma: this.prisma,
          secrets: this.secrets,
          refresher: this.refresher,
        },
        scope,
      );
    } catch (error) {
      if (error instanceof MercadoPagoAccountError) {
        throw pointUnavailable(error.reason);
      }
      throw error;
    }

    const credential: MercadoPagoCredential = {
      accessToken: conta.accessToken,
      accountRef: conta.accountRef,
      environment: ambienteDoToken(conta.accessToken),
      notificationUrl: this.notificationUrl(),
    };
    return new MercadoPagoPointClient(credential, this.http);
  }

  /**
   * "Esta filial consegue cobrar na maquininha?" — as DUAS metades, sem abrir
   * credencial e sem lancar.
   *
   * Aqui, ao contrario de `for()`, a maquininha entra na conta: quem chama esta
   * decidindo se DESENHA o botao de debito na tela do garcom, e um botao que
   * existe para dar erro e pior do que um botao ausente. Ele descobre no meio
   * do atendimento, com o cliente esperando.
   */
  async availableFor(scope: PointScope): Promise<boolean> {
    const [conta, maquininha] = await Promise.all([
      this.prisma.paymentProviderAccount.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          provider: MERCADOPAGO_PROVIDER,
          status: 'ACTIVE',
        },
        select: { credentialRef: true, externalAccountRef: true },
      }),
      this.prisma.paymentTerminal.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          provider: MERCADOPAGO_PROVIDER,
          active: true,
        },
        select: { id: true },
      }),
    ]);
    return Boolean(
      conta?.credentialRef && conta.externalAccountRef && maquininha,
    );
  }

  private notificationUrl(): string {
    return this.config.get<string>('MERCADOPAGO_WEBHOOK_URL', '') ?? '';
  }
}
