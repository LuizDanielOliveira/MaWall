/**
 * A CONTA DO MERCADO PAGO DA FILIAL, para ler o cartao passado na maquininha
 * nao integrada (Point Mini NFC 2).
 *
 * Usa o MESMO resolvedor do Pix, do cartao online e da Point integrada
 * (`resolverContaDoMercadoPago`): quem recebe o dinheiro da filial e uma
 * pergunta so, e duas copias dela divergiriam em silencio. Diferente do
 * registry da Point integrada, aqui nao ha aparelho pareado: a Mini nao e
 * comandada por sistema nenhum, entao basta a conta. Comentario sem acento de
 * proposito (catraca de i18n).
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  INTEGRATION_HTTP_TRANSPORT,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  CardMachineProviderUnavailableError,
  MercadoPagoCardMachineClient,
} from './mercadopago-card-machine.client';
import {
  MERCADOPAGO_PROVIDER,
  MERCADOPAGO_TOKEN_REFRESHER,
  MercadoPagoAccountError,
  ambienteDoToken,
  resolverContaDoMercadoPago,
  type MercadoPagoTokenRefresher,
} from './mercadopago-provider.registry';

export type CardMachineScope = { tenantId: string; branchId: string };

@Injectable()
export class MercadoPagoCardMachineRegistry {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretResolverService,
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly http: IntegrationHttpTransport,
    @Optional()
    @Inject(MERCADOPAGO_TOKEN_REFRESHER)
    private readonly refresher?: MercadoPagoTokenRefresher,
  ) {}

  async for(scope: CardMachineScope): Promise<MercadoPagoCardMachineClient> {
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
        throw new CardMachineProviderUnavailableError(error.reason);
      }
      throw error;
    }
    return new MercadoPagoCardMachineClient(
      {
        accessToken: conta.accessToken,
        accountRef: conta.accountRef,
        environment: ambienteDoToken(conta.accessToken),
      },
      this.http,
    );
  }

  /**
   * "Esta filial consegue procurar o pagamento da maquininha?" — sem abrir
   * credencial e sem lancar. So para a tela decidir se mostra a busca; quem
   * vincula chama `for()`, porque o lojista pode ter revogado o vinculo entre
   * uma pergunta e outra.
   */
  async availableFor(scope: CardMachineScope): Promise<boolean> {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: MERCADOPAGO_PROVIDER,
        status: 'ACTIVE',
      },
      select: { credentialRef: true, externalAccountRef: true },
    });
    return Boolean(conta?.credentialRef && conta.externalAccountRef);
  }
}
