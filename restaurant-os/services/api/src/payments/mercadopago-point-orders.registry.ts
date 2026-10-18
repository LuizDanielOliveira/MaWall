/**
 * RESOLUCAO DA API DE ORDERS — a credencial da filial, e SO ela.
 *
 * No molde de `mercadopago-point.registry.ts` (o legado, que fica como esta):
 * o registry responde "consigo falar com o provedor desta filial?", e quem
 * pergunta "para qual aparelho mando esta cobranca?" e o servico, que le o
 * `PaymentTerminal` no banco. Duas perguntas, dois donos.
 *
 * A diferenca deliberada e a guarda de transacao. `for()` abre a credencial, e
 * abrir pode RENOVAR o token pela rede (`freshAccount`). Dentro da transacao do
 * kernel isso seguraria a conexao do Postgres pelo tempo do timeout do
 * provedor, e o defeito so apareceria sob carga, com o pool esgotado na hora do
 * rush (risco 16 do legado). Aqui a regressao falha alto, em teste.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  INTEGRATION_HTTP_TRANSPORT,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { MercadoPagoPointOrdersClient } from './mercadopago-point-orders.client';
import {
  MERCADOPAGO_TOKEN_REFRESHER,
  MercadoPagoAccountError,
  ambienteDoToken,
  resolverContaDoMercadoPago,
  type MercadoPagoTokenRefresher,
} from './mercadopago-provider.registry';
import type { PointOrdersRegistry } from './point-orders.port';
import { pointUnavailable, type PointScope } from './point-terminal.port';

/** O `platform_id` que o Mercado Pago atribui ao MaWall. Opcional. */
const PLATFORM_ID = /^[A-Za-z0-9_-]{1,64}$/;

@Injectable()
export class MercadoPagoPointOrdersRegistry implements PointOrdersRegistry {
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

  async for(scope: PointScope): Promise<MercadoPagoPointOrdersClient> {
    if (this.prisma.hasAmbientTransaction()) {
      throw new Error('PAYMENT_POINT_ORDERS_REGISTRY_INSIDE_TRANSACTION');
    }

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

    return new MercadoPagoPointOrdersClient(
      {
        accessToken: conta.accessToken,
        accountRef: conta.accountRef,
        environment: ambienteDoToken(conta.accessToken),
      },
      this.http,
      { platformId: this.platformId() },
    );
  }

  /**
   * `MERCADOPAGO_PLATFORM_ID`, quando configurado e bem formado. Valor torto
   * nao derruba a cobranca: o campo e opcional no provedor, e sem ele a order
   * sai igual, so sem a marca do integrador.
   */
  private platformId(): string | null {
    const bruto = this.config.get<string>('MERCADOPAGO_PLATFORM_ID', '') ?? '';
    const valor = bruto.trim();
    return PLATFORM_ID.test(valor) ? valor : null;
  }
}
