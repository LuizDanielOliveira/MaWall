/**
 * QUEM RECEBE A COBRANCA NOVA — Mercado Pago ou PagBank, por metodo.
 *
 * A filial escolhe em Configuracoes: Pix por uma conta, cartao por outra (ou as
 * duas pela mesma). Este roteador e a UNICA leitura dessa escolha, e ele so e
 * consultado para EMITIR. Toda cobranca ja emitida carrega `provider` e
 * `accountRef` na propria linha e e consultada, liquidada e estornada pelo
 * provedor que esta nela — trocar a escolha amanha nao muda para onde se
 * pergunta sobre o dinheiro de ontem.
 *
 * Ele implementa as duas portas (`PixOnlineProviderRegistry` e
 * `CardOnlineProviderRegistry`) para que quem emite nao precise saber que ha
 * dois provedores. Os registries do Mercado Pago continuam injetados onde o
 * codigo pergunta especificamente pela conta do Mercado Pago (maquininha,
 * consulta, estorno, chargeback); por isso este roteador NAO substitui os
 * tokens `PIX_ONLINE_PROVIDER_REGISTRY`/`CARD_ONLINE_PROVIDER_REGISTRY`.
 */

import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  INTEGRATION_HTTP_TRANSPORT,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  cardOnlineUnavailable,
  type CardOnlineProvider,
  type CardOnlineProviderRegistry,
  type CardOnlineScope,
} from './card-online-provider.port';
import { MercadoPagoCardRegistry } from './mercadopago-card.registry';
import {
  MERCADOPAGO_PROVIDER,
  MercadoPagoProviderRegistry,
} from './mercadopago-provider.registry';
import {
  PAGBANK_PROVIDER,
  PagBankAccountClient,
  PagBankCardProvider,
  PagBankPixProvider,
} from './pagbank-account.client';
import { PagBankConnectService } from './pagbank-connect.service';
import {
  pixOnlineUnavailable,
  type PixOnlineProvider,
  type PixOnlineProviderRegistry,
  type PixOnlineScope,
} from './pix-online-provider.port';

export const ONLINE_PAYMENT_ROUTER = Symbol('ONLINE_PAYMENT_ROUTER');

type Metodo = 'pix' | 'card';

@Injectable()
export class OnlinePaymentRouter implements PixOnlineProviderRegistry {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mercadoPagoPix: MercadoPagoProviderRegistry,
    private readonly mercadoPagoCard: MercadoPagoCardRegistry,
    private readonly pagbank: PagBankConnectService,
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly http: IntegrationHttpTransport,
  ) {}

  /** O provedor escolhido pela filial para o metodo. Padrao: Mercado Pago. */
  async chosen(scope: PixOnlineScope, metodo: Metodo): Promise<string> {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: { publicOrderPixProvider: true, publicOrderCardProvider: true },
    });
    const escolha =
      metodo === 'pix'
        ? settings?.publicOrderPixProvider
        : settings?.publicOrderCardProvider;
    return escolha === PAGBANK_PROVIDER
      ? PAGBANK_PROVIDER
      : MERCADOPAGO_PROVIDER;
  }

  // --- Pix -----------------------------------------------------------------

  async for(scope: PixOnlineScope): Promise<PixOnlineProvider> {
    if ((await this.chosen(scope, 'pix')) === PAGBANK_PROVIDER) {
      return new PagBankPixProvider(await this.pagbankClient(scope, 'pix'));
    }
    return this.mercadoPagoPix.for(scope);
  }

  async availableFor(scope: PixOnlineScope): Promise<boolean> {
    if ((await this.chosen(scope, 'pix')) === PAGBANK_PROVIDER) {
      const pronto = await this.pagbank.readiness(scope);
      return pronto.linked && pronto.identityReady;
    }
    return this.mercadoPagoPix.availableFor(scope);
  }

  // --- cartao --------------------------------------------------------------

  async cardFor(scope: CardOnlineScope): Promise<CardOnlineProvider> {
    if ((await this.chosen(scope, 'card')) === PAGBANK_PROVIDER) {
      const provedor = new PagBankCardProvider(
        await this.pagbankClient(scope, 'card'),
      );
      if (!provedor.publicKey) throw cardOnlineUnavailable('NO_PUBLIC_KEY');
      return provedor;
    }
    return this.mercadoPagoCard.for(scope);
  }

  async publicKeyFor(scope: CardOnlineScope): Promise<string | null> {
    return (await this.cardAccountFor(scope))?.publicKey ?? null;
  }

  /** O que a loja precisa para desenhar o formulario certo: provedor e chave. */
  async cardAccountFor(
    scope: CardOnlineScope,
  ): Promise<{ provider: string; publicKey: string } | null> {
    if ((await this.chosen(scope, 'card')) === PAGBANK_PROVIDER) {
      const pronto = await this.pagbank.readiness(scope);
      return pronto.linked && pronto.identityReady && pronto.publicKey
        ? { provider: PAGBANK_PROVIDER, publicKey: pronto.publicKey }
        : null;
    }
    const chave = await this.mercadoPagoCard.publicKeyFor(scope);
    return chave ? { provider: MERCADOPAGO_PROVIDER, publicKey: chave } : null;
  }

  // --- PagBank por conta, para quem consulta e estorna ---------------------

  /**
   * O cliente da conta PagBank da filial — usado por quem consulta ou estorna
   * uma cobranca `pagbank` JA EMITIDA, independente da escolha atual.
   */
  async pagbankClient(
    scope: PixOnlineScope,
    metodo: Metodo = 'pix',
  ): Promise<PagBankAccountClient> {
    const resultado = await this.pagbank.freshCredential(scope);
    if (!resultado.ok) {
      throw metodo === 'card'
        ? cardOnlineUnavailable(resultado.reason)
        : pixOnlineUnavailable(resultado.reason);
    }
    return new PagBankAccountClient(resultado.credential, this.http);
  }
}

/**
 * Adaptador para quem so conhece a porta de cartao (`for`): o roteador expoe o
 * cartao como `cardFor` porque o `for` dele e o do Pix.
 */
export function cardRegistryOf(
  router: OnlinePaymentRouter,
): CardOnlineProviderRegistry {
  return {
    for: (scope) => router.cardFor(scope),
    publicKeyFor: (scope) => router.publicKeyFor(scope),
  };
}
