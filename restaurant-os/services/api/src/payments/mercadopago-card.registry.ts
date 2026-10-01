/**
 * RESOLUCAO DA CONTA QUE RECEBE NO CARTAO — uma por filial, sem fallback.
 *
 * Gemeo de `MercadoPagoProviderRegistry`, e deliberadamente uma CLASSE
 * SEPARADA em vez de um segundo metodo naquela. Duas razoes, e nenhuma e
 * estetica:
 *
 *  1. `PixOnlineProviderRegistry.for()` e `CardOnlineProviderRegistry.for()`
 *     tem o mesmo nome e retornos diferentes. Uma classe so nao consegue
 *     implementar as duas interfaces, e renomear um dos metodos para caber
 *     apagaria a simetria justamente onde ela ajuda a ler;
 *
 *  2. o cartao tem uma condicao a mais que o Pix nao tem — a chave publica — e
 *     ela precisa poder recusar SOZINHA. Uma filial com Pix perfeito e sem
 *     chave publica nao oferece cartao, e isso nao pode derrubar o Pix junto.
 *
 * O que NAO se duplica e a pergunta cara: de quem e a conta e da para abrir.
 * Isso mora em `resolverContaDoMercadoPago`, uma implementacao unica que os
 * dois registries chamam. Duas copias dela seriam dois relogios sobre para onde
 * vai o dinheiro — e o dia em que divergissem, uma filial cobraria cartao numa
 * conta e Pix em outra, sem nada ficar vermelho.
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  INTEGRATION_HTTP_TRANSPORT,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { MercadoPagoWalletClient } from './mercadopago-wallet.client';
import {
  cardOnlineUnavailable,
  type CardOnlineProvider,
  type CardOnlineProviderRegistry,
  type CardOnlineScope,
} from './card-online-provider.port';
import {
  MercadoPagoCardClient,
  type MercadoPagoCardCredential,
} from './mercadopago-card.client';
import {
  MERCADOPAGO_PROVIDER,
  MERCADOPAGO_TOKEN_REFRESHER,
  MercadoPagoAccountError,
  ambienteDaChavePublica,
  ambienteDoToken,
  resolverContaDoMercadoPago,
  type MercadoPagoTokenRefresher,
} from './mercadopago-provider.registry';

@Injectable()
export class MercadoPagoCardRegistry implements CardOnlineProviderRegistry {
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

  async for(scope: CardOnlineScope): Promise<CardOnlineProvider> {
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
        throw cardOnlineUnavailable(error.reason);
      }
      throw error;
    }

    /*
     * A CHAVE PUBLICA RECUSA SOZINHA, e a recusa tem codigo proprio.
     *
     * Uma filial vinculada antes de a coluna existir tem credencial valida,
     * conta correta e Pix funcionando — e nao tem como tokenizar cartao no
     * navegador. Sem `NO_PUBLIC_KEY`, esse caso viraria `NO_ACCOUNT_LINKED`, e
     * a tela diria ao lojista "voce nunca vinculou uma conta" enquanto o Pix
     * dele emite QR normalmente. A mensagem certa e outra: refaca a
     * autorizacao, que e o unico caminho pelo qual a chave chega.
     */
    if (!conta.publicKey) throw cardOnlineUnavailable('NO_PUBLIC_KEY');

    /*
     * AS DUAS CREDENCIAIS PRECISAM SER DO MESMO AMBIENTE.
     *
     * O navegador tokeniza com a CHAVE PUBLICA; esta API cobra com o TOKEN. Se
     * as duas forem de ambientes diferentes, cada metade da transacao acontece
     * num mundo — e o provedor recusa, corretamente, o token que nao pertence a
     * conta que esta cobrando.
     *
     * POR QUE ISSO PRECISA MORRER AQUI e nao no provedor: a recusa que volta de
     * la e `cc_rejected_*`, o mesmo vocabulario de "cartao sem limite" e "dados
     * incorretos". A tela entao manda o cliente conferir dezesseis digitos que
     * estao certos, ele tenta de novo, e falha de novo. O lojista ve recusa em
     * serie e conclui que o cartao nao funciona. Um erro de CONFIGURACAO
     * disfarcado de erro do PORTADOR e a forma mais cara de esconder um defeito:
     * ninguem procura no lugar certo.
     *
     * `ENVIRONMENT_MISMATCH` e do mesmo naipe de `NO_PUBLIC_KEY`: um estado que
     * so o lojista conserta, com a mesma acao (refazer a autorizacao), e que a
     * tela dele precisa saber nomear. O cliente com fome nunca ve nenhum dos
     * dois — para ele o cartao simplesmente nao aparece.
     */
    const ambienteDoCartao = ambienteDoToken(conta.accessToken);
    if (ambienteDaChavePublica(conta.publicKey) !== ambienteDoCartao) {
      throw cardOnlineUnavailable('ENVIRONMENT_MISMATCH');
    }

    const credential: MercadoPagoCardCredential = {
      accessToken: conta.accessToken,
      accountRef: conta.accountRef,
      publicKey: conta.publicKey,
      environment: ambienteDoCartao,
      notificationUrl: this.notificationUrl(),
    };
    return new MercadoPagoCardClient(credential, this.http);
  }

  async walletFor(scope: CardOnlineScope): Promise<MercadoPagoWalletClient> {
    const account = await resolverContaDoMercadoPago(
      { prisma: this.prisma, secrets: this.secrets, refresher: this.refresher },
      scope,
    );
    const environment = ambienteDoToken(account.accessToken);
    if (
      !account.publicKey ||
      ambienteDaChavePublica(account.publicKey) !== environment
    )
      throw cardOnlineUnavailable('ENVIRONMENT_MISMATCH');
    return new MercadoPagoWalletClient(
      {
        accessToken: account.accessToken,
        accountRef: account.accountRef,
        publicKey: account.publicKey,
        environment,
        notificationUrl: this.notificationUrl(),
      },
      this.http,
    );
  }

  /**
   * A chave que a LOJA PUBLICA precisa imprimir, sem abrir credencial nenhuma.
   *
   * Repare que este caminho nao toca o cofre e nao renova token: ele responde
   * uma pergunta de TELA ("desenho o formulario de cartao?"), e ela e feita a
   * cada carregamento do cardapio por um visitante anonimo. Abrir credencial
   * ali seria pagar uma operacao privilegiada por pageview — e, pior, colocar o
   * cofre no caminho de uma rota publica.
   *
   * `null` significa "esta filial nao oferece cartao" e cobre os tres casos que
   * a loja trata igual: nunca vinculou, vinculo revogado, ou vinculada sem
   * chave. A distincao entre eles importa para o PAINEL do lojista (ver
   * `MercadoPagoAccountStatus.cardReady`), nunca para o cliente com fome.
   */
  async publicKeyFor(scope: CardOnlineScope): Promise<string | null> {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: MERCADOPAGO_PROVIDER,
        status: 'ACTIVE',
      },
      select: {
        credentialRef: true,
        externalAccountRef: true,
        publicKey: true,
        environment: true,
      },
    });
    if (!conta?.credentialRef || !conta.externalAccountRef) return null;
    if (!conta.publicKey) return null;

    /*
     * O AMBIENTE TAMBEM FECHA A PORTA AQUI, e nao so na hora de cobrar.
     *
     * `for()` ja recusa o par divergente com `ENVIRONMENT_MISMATCH`, mas
     * recusar la e recusar TARDE: o cliente montou a sacola, digitou nome,
     * telefone, os dezesseis digitos e o CPF, e so entao descobre. Se a loja
     * nao tem como cobrar no cartao, o lugar de dizer isso e antes de desenhar
     * o formulario — a mesma doutrina do `online-pix-policy.ts`.
     *
     * A COMPARACAO E CONTRA A COLUNA, e nao contra o token, de proposito: este
     * caminho responde uma pergunta de TELA a cada carregamento do cardapio por
     * um visitante anonimo, e abrir o cofre por pageview para ler um prefixo
     * seria pagar uma operacao privilegiada por curiosidade. A coluna existe
     * exatamente para ser CONSULTADA sem abrir credencial.
     *
     * E se a coluna estiver errada, isto tambem fecha — o que e o
     * comportamento certo. Coluna dizendo um ambiente e chave publica dizendo
     * outro e, por si so, um vinculo em que ninguem deveria confiar para mover
     * dinheiro.
     */
    if (ambienteDaChavePublica(conta.publicKey) !== conta.environment) {
      return null;
    }
    return conta.publicKey;
  }

  private notificationUrl(): string {
    return this.config.get<string>('MERCADOPAGO_WEBHOOK_URL', '') ?? '';
  }

  /*
   * AQUI JA MOROU UM `threeDsMode()` LENDO `MERCADOPAGO_CARD_THREE_DS` — e o
   * tumulo fica de aviso. O modo `mandatory` que essa env oferecia NAO EXISTE
   * no contrato do `/v1/payments` (a doc so admite `not_supported` e
   * `optional`), e o provedor respondia ao membro desconhecido com 500 interno
   * sem causa: tres cobrancas reais de 28/08/2026 morreram assim. O valor que
   * liga o 3DS e um literal no proprio client — ver o comentario do payload em
   * `mercadopago-card.client.ts` — porque foi justamente a configurabilidade
   * que deixou o valor invalido entrar.
   */
}
