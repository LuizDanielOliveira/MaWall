/**
 * RESOLUCAO DA CONTA QUE RECEBE — uma por filial, sem fallback.
 *
 * Este arquivo e o antidoto de um defeito especifico: `pagseguro.client.ts` le
 * `PAGSEGURO_TOKEN` do ambiente e `tenantId` nao aparece nele nenhuma vez. Toda
 * cobranca Pix de toda filial de todo cliente credita a mesma conta. O sintoma
 * e nenhum: o QR nasce, o cliente paga, a comanda fecha. So o extrato conta.
 *
 * A correcao estrutural nao e uma verificacao a mais — e a AUSENCIA de um
 * caminho. Nao existe aqui leitura de credencial do `ConfigService`, nao existe
 * provedor `default`, e a filial sem vinculo produz um erro tipado. Se um dia
 * alguem quiser "so um fallbackzinho para nao quebrar", vai ter que escrever a
 * leitura de ambiente do zero, e ai o diff mostra o que esta acontecendo.
 *
 * O segredo e aberto com ESCOPO (`SecretResolverService.resolve(ref, escopo)`),
 * onde o escopo entra como AAD do AES-GCM. Isso vai alem de politica: a
 * credencial da filial A e criptograficamente inabrivel sob o escopo da filial
 * B. Um `credentialRef` copiado para a linha errada por erro de migracao nao
 * abre — falha, em vez de mandar dinheiro para o lugar errado em silencio.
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
  MercadoPagoPixClient,
  type MercadoPagoCredential,
} from './mercadopago.client';
import {
  pixOnlineUnavailable,
  type PixOnlineEnvironment,
  type PixOnlineProvider,
  type PixOnlineProviderRegistry,
  type PixOnlineScope,
} from './pix-online-provider.port';

export const MERCADOPAGO_PROVIDER = 'mercadopago';

/**
 * O PAR DE TOKENS, selado junto.
 *
 * Junto e nao em duas colunas porque o provedor os devolve na mesma resposta e
 * ambos giram na mesma renovacao. Separados, existiria uma janela entre gravar
 * um e gravar o outro em que a linha teria um par que nunca existiu — e o
 * sintoma seria uma renovacao que funciona uma vez e nunca mais.
 */
export interface MercadoPagoTokenPair {
  accessToken: string;
  refreshToken: string;
}

export function parseTokenPair(plaintext: string): MercadoPagoTokenPair | null {
  try {
    const bruto: unknown = JSON.parse(plaintext);
    if (!bruto || typeof bruto !== 'object') return null;
    const { accessToken, refreshToken } = bruto as Record<string, unknown>;
    if (typeof accessToken !== 'string' || !accessToken) return null;
    if (typeof refreshToken !== 'string' || !refreshToken) return null;
    return { accessToken, refreshToken };
  } catch {
    return null;
  }
}

/**
 * Porta de renovacao. OPCIONAL para que o registry seja testavel sozinho e para
 * que a ausencia do servico OAuth degrade para "credencial usada como esta" em
 * vez de derrubar cobranca. Implementada em `mercadopago-oauth.service.ts`.
 */
export const MERCADOPAGO_TOKEN_REFRESHER = Symbol(
  'MERCADOPAGO_TOKEN_REFRESHER',
);

export interface MercadoPagoTokenRefresher {
  /**
   * Devolve um access token valido para a conta, renovando se preciso.
   * `null` significa "nao consegui renovar" — quem chama trata como vinculo
   * revogado, nunca como "tenta com o velho mesmo".
   */
  freshAccessToken(input: {
    tenantId: string;
    branchId: string;
    accountId: string;
  }): Promise<string | null>;
}

/**
 * O ambiente sai do PROPRIO token, e nao de uma coluna.
 *
 * `environment = 'sandbox'` gravado com um token `APP_USR-` dentro seria um
 * sistema inteiro convencido de estar em teste enquanto move dinheiro real — a
 * mesma classe do defeito que fez uma cobranca de outro ambiente ser consultada
 * contra o provedor errado. A coluna existe para poder CONSULTAR quem esta em
 * que ambiente; a decisao em execucao sai do prefixo, que nao pode divergir.
 */
export function ambienteDoToken(token: string): PixOnlineEnvironment {
  return token.startsWith('TEST-') ? 'sandbox' : 'production';
}

@Injectable()
export class MercadoPagoProviderRegistry implements PixOnlineProviderRegistry {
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

  async for(scope: PixOnlineScope): Promise<PixOnlineProvider> {
    const conta = await this.activeAccount(scope);
    if (!conta) throw pixOnlineUnavailable('NO_ACCOUNT_LINKED');

    /*
     * Estes dois nulos sao teoricamente impossiveis: ha um CHECK no banco
     * exigindo `credentialRef` e `externalAccountRef` nao-nulos quando o status
     * e ACTIVE. A verificacao fica assim mesmo porque o CHECK protege o BANCO e
     * este codigo tambem roda contra dublês de teste, onde o CHECK nao existe —
     * e um dublê que devolve ACTIVE sem credencial deve falhar como falha em
     * producao, nao explodir com TypeError numa linha adiante.
     */
    if (!conta.credentialRef || !conta.externalAccountRef) {
      throw pixOnlineUnavailable('NO_ACCOUNT_LINKED');
    }

    const accessToken = await this.accessToken(scope, conta);

    const credential: MercadoPagoCredential = {
      accessToken,
      accountRef: conta.externalAccountRef,
      environment: ambienteDoToken(accessToken),
      notificationUrl: this.notificationUrl(),
    };
    return new MercadoPagoPixClient(credential, this.http);
  }

  /**
   * Responde sem abrir credencial e sem lancar. Existe para a tela decidir se
   * mostra o botao de Pix; NUNCA para decidir cobranca. Quem cobra chama
   * `for()` — a diferenca importa porque entre esta consulta e a cobranca o
   * lojista pode ter revogado o vinculo no painel do Mercado Pago, e so a
   * tentativa real descobre isso.
   */
  async availableFor(scope: PixOnlineScope): Promise<boolean> {
    const conta = await this.activeAccount(scope);
    return Boolean(conta?.credentialRef && conta.externalAccountRef);
  }

  private activeAccount(scope: PixOnlineScope) {
    return this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: MERCADOPAGO_PROVIDER,
        status: 'ACTIVE',
      },
      select: { id: true, credentialRef: true, externalAccountRef: true },
    });
  }

  /**
   * Abre a credencial da filial — renovando antes, se houver renovador.
   *
   * A ordem importa. Renovar primeiro e abrir depois evita o caso em que o
   * token guardado ja venceu: o Mercado Pago devolve 180 dias, o que significa
   * que a primeira quebra chegaria meio ano depois do vinculo, com ninguem
   * lembrando de onde ela vem. Se o renovador diz que nao conseguiu, o vinculo
   * esta revogado — usar o token velho so trocaria um erro claro por um 401 no
   * meio da cobranca.
   */
  private async accessToken(
    scope: PixOnlineScope,
    conta: { id: string; credentialRef: string | null },
  ): Promise<string> {
    if (this.refresher) {
      const renovado = await this.refresher.freshAccessToken({
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        accountId: conta.id,
      });
      if (!renovado) throw pixOnlineUnavailable('ACCOUNT_REVOKED');
      return renovado;
    }

    let plaintext: string;
    try {
      plaintext = await this.secrets.resolve(conta.credentialRef as string, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: MERCADOPAGO_PROVIDER,
      });
    } catch {
      /*
       * O catch e NU de proposito: a excecao do cofre pode carregar a ref e o
       * digest do escopo, e nada disso deve subir por um caminho que termina em
       * log de requisicao. Quem trata sabe o que fazer com
       * `CREDENTIAL_UNREADABLE`; o detalhe fica no cofre.
       */
      throw pixOnlineUnavailable('CREDENTIAL_UNREADABLE');
    }

    const par = parseTokenPair(plaintext);
    if (!par) throw pixOnlineUnavailable('CREDENTIAL_UNREADABLE');
    return par.accessToken;
  }

  private notificationUrl(): string {
    return this.config.get<string>('MERCADOPAGO_WEBHOOK_URL', '') ?? '';
  }
}
