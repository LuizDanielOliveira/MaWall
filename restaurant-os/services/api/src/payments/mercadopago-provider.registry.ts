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
   * Devolve token, chave publica e recebedor da mesma versao da conta.
   * Renova quando necessario; `null` fecha a cobranca, sem fallback local.
   */
  freshAccount(input: {
    tenantId: string;
    branchId: string;
    accountId: string;
  }): Promise<ContaDoMercadoPago | null>;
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

/**
 * O AMBIENTE DA CHAVE PUBLICA — a outra metade do par, e ela nao era olhada.
 *
 * O Mercado Pago prefixa as DUAS credenciais pelo ambiente: `TEST-` em teste,
 * `APP_USR-` em producao. Ate 27/08/2026 so o token era lido; a chave publica
 * era gravada e repassada ao navegador sem ninguem perguntar de onde ela vinha.
 *
 * O DEFEITO QUE ISSO PRODUZ e da pior especie: silencioso, por transacao, e
 * indistinguivel de um cartao ruim. Com a chave de TESTE e o token de PRODUCAO
 * (ou o inverso), o navegador tokeniza contra um ambiente e a API cobra no
 * outro. O provedor recusa — corretamente — e o cliente le "confira os dados do
 * cartao" sobre dezesseis digitos que estao certos. O lojista ve recusa em
 * serie e conclui que "o cartao nao funciona".
 *
 * As duas chegam na MESMA escrita do vinculo, entao divergir exige um vinculo
 * feito pela metade, uma copia manual no cofre, ou uma aplicacao de teste
 * autorizada por engano no painel do provedor. Nenhuma dessas e exotica — a
 * ultima e literalmente um clique no lugar errado durante o OAuth.
 */
export function ambienteDaChavePublica(
  publicKey: string,
): PixOnlineEnvironment {
  return publicKey.startsWith('TEST-') ? 'sandbox' : 'production';
}

/**
 * A CONTA ABERTA — um retrato so, para os dois trilhos.
 *
 * `publicKey` viaja junto de proposito, mesmo o Pix nao usando: ela e um campo
 * DA MESMA CONTA, gravado na mesma escrita do vinculo. Um retrato que trouxesse
 * o token de uma conta e obrigasse a segunda consulta para a chave publica
 * abriria a janela em que as duas descrevem contas diferentes — o navegador
 * tokenizando para um lado enquanto a API cobra do outro.
 */
export interface ContaDoMercadoPago {
  accountId: string;
  accessToken: string;
  accountRef: string;
  publicKey: string | null;
}

export type MercadoPagoAccountFailure =
  'NO_ACCOUNT_LINKED' | 'ACCOUNT_REVOKED' | 'CREDENTIAL_UNREADABLE';

/**
 * Recusa NEUTRA de trilho. Cada registry a traduz para o vocabulario da sua
 * porta (`pixOnlineUnavailable`, `cardOnlineUnavailable`).
 *
 * Ela existe para que a resolucao da conta nao precise saber se quem perguntou
 * vai emitir um QR ou cobrar um cartao. No dia em que houver um terceiro
 * trilho, a resposta a "de quem e esta conta e da para abrir?" continua sendo
 * uma so.
 */
export class MercadoPagoAccountError extends Error {
  readonly name = 'MercadoPagoAccountError';
  constructor(readonly reason: MercadoPagoAccountFailure) {
    super(reason);
  }
}

export interface ResolucaoDeConta {
  prisma: PrismaService;
  secrets: SecretResolverService;
  refresher?: MercadoPagoTokenRefresher;
}

/**
 * DE QUEM E A CONTA DESTA FILIAL, E DA PARA ABRIR? — uma implementacao, e uma so.
 *
 * Esta funcao e livre e nao um metodo porque ela e compartilhada por DOIS
 * registries (Pix e cartao) que nao herdam um do outro. Duplica-la seria criar
 * dois relogios para a pergunta mais cara do sistema: quem recebe o dinheiro. O
 * dia em que as duas copias divergissem, uma filial cobraria cartao numa conta
 * e Pix em outra, e nada ficaria vermelho.
 *
 * A ORDEM IMPORTA: renovar antes de abrir. O Mercado Pago devolve 180 dias, o
 * que significa que a primeira quebra chegaria meio ano depois do vinculo, com
 * ninguem lembrando de onde ela vem. Se o renovador diz que nao conseguiu, o
 * vinculo esta revogado — usar o token velho so trocaria um erro claro por um
 * 401 no meio da cobranca.
 */
export async function resolverContaDoMercadoPago(
  deps: ResolucaoDeConta,
  scope: PixOnlineScope,
): Promise<ContaDoMercadoPago> {
  const conta = await deps.prisma.paymentProviderAccount.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      provider: MERCADOPAGO_PROVIDER,
      status: 'ACTIVE',
    },
    select: {
      id: true,
      credentialRef: true,
      externalAccountRef: true,
      publicKey: true,
    },
  });

  /*
   * Estes dois nulos sao teoricamente impossiveis: ha um CHECK no banco
   * exigindo `credentialRef` e `externalAccountRef` nao-nulos quando o status e
   * ACTIVE. A verificacao fica assim mesmo porque o CHECK protege o BANCO e
   * este codigo tambem roda contra dubles de teste, onde o CHECK nao existe — e
   * um duble que devolve ACTIVE sem credencial deve falhar como falha em
   * producao, nao explodir com TypeError numa linha adiante.
   */
  if (!conta?.credentialRef || !conta.externalAccountRef) {
    throw new MercadoPagoAccountError('NO_ACCOUNT_LINKED');
  }

  if (deps.refresher) {
    // O renovador le e devolve o par inteiro da mesma versao. Combinar somente
    // o token novo com publicKey/accountRef desta leitura misturava vinculos.
    const renewed = await deps.refresher.freshAccount({
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      accountId: conta.id,
    });
    if (!renewed) throw new MercadoPagoAccountError('ACCOUNT_REVOKED');
    return renewed;
  }

  const accessToken = await abrirToken(deps, scope, {
    id: conta.id,
    credentialRef: conta.credentialRef,
  });

  return {
    accountId: conta.id,
    accessToken,
    accountRef: conta.externalAccountRef,
    publicKey: conta.publicKey ?? null,
  };
}

async function abrirToken(
  deps: ResolucaoDeConta,
  scope: PixOnlineScope,
  conta: { id: string; credentialRef: string },
): Promise<string> {
  let plaintext: string;
  try {
    plaintext = await deps.secrets.resolve(conta.credentialRef, {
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
    throw new MercadoPagoAccountError('CREDENTIAL_UNREADABLE');
  }

  const par = parseTokenPair(plaintext);
  if (!par) throw new MercadoPagoAccountError('CREDENTIAL_UNREADABLE');
  return par.accessToken;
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
    let conta: ContaDoMercadoPago;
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
      // A traducao para o vocabulario DESTE trilho. O resolvedor nao sabe se
      // quem perguntou vai emitir um QR ou cobrar um cartao, e nao deve saber.
      if (error instanceof MercadoPagoAccountError) {
        throw pixOnlineUnavailable(error.reason);
      }
      throw error;
    }

    const credential: MercadoPagoCredential = {
      accessToken: conta.accessToken,
      accountRef: conta.accountRef,
      environment: ambienteDoToken(conta.accessToken),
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

  private notificationUrl(): string {
    return this.config.get<string>('MERCADOPAGO_WEBHOOK_URL', '') ?? '';
  }
}
