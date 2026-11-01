/**
 * O VINCULO DA CONTA PAGBANK DO RESTAURANTE — PagBank Connect (OAuth 2).
 *
 * O desenho e o do Mercado Pago (`mercadopago-oauth.service.ts`): o lojista
 * clica, autoriza NA TELA DO PAGBANK, volta com um `code` de uso unico, e o
 * MaWall troca o `code` pelo par de tokens da conta dele. O MaWall nunca ve a
 * senha do lojista e nunca toca no dinheiro: toda cobranca sai com o token da
 * conta que recebe.
 *
 * O QUE MUDA EM RELACAO AO MERCADO PAGO, e cada diferenca foi lida na
 * documentacao do Connect (31/10/2026):
 *
 *  - a troca do `code` e a renovacao sao autenticadas com o token da CONTA DA
 *    PLATAFORMA (`PAGSEGURO_TOKEN`) mais `X_CLIENT_ID`/`X_CLIENT_SECRET` da
 *    aplicacao Connect, e nao com client_id/secret no corpo;
 *  - o `state` aceita no maximo 128 caracteres alfanumericos, entao nao cabe o
 *    envelope assinado do Mercado Pago. Aqui ele e `publicId + instante +
 *    HMAC`, e a autoridade continua sendo a assinatura;
 *  - a renovacao ROTACIONA o refresh token (o anterior morre na hora), entao o
 *    par e regravado inteiro, sob CAS, como no Mercado Pago;
 *  - a chave publica de cifragem do cartao nao vem na resposta do token: ela e
 *    criada com o token da propria conta (`POST /public-keys`);
 *  - o PagBank exige e-mail e CPF/CNPJ em todo pedido. Eles sao lidos da conta
 *    quando o provedor responde; senao, o lojista informa na tela.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  INTEGRATION_HTTP_TRANSPORT,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  MASTER_KEY_PROVIDER,
  type MasterKeyProvider,
} from '../secrets/master-key.provider';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import {
  PAGBANK_PROVIDER,
  type PagBankAccountCredential,
} from './pagbank-account.client';

const API_PRODUCTION = 'https://api.pagseguro.com';
const API_SANDBOX = 'https://sandbox.api.pagseguro.com';
const AUTHORIZE_PRODUCTION =
  'https://connect.pagseguro.uol.com.br/oauth2/authorize';
const AUTHORIZE_SANDBOX =
  'https://connect.sandbox.pagseguro.uol.com.br/oauth2/authorize';

/** Permissoes pedidas ao lojista: cobrar, consultar, estornar, ler cadastro. */
export const PAGBANK_SCOPES =
  'payments.read payments.create payments.refund accounts.read';

const STATE_TTL_MS = 15 * 60 * 1000;
const ROTULO_STATE = 'pagbank-connect-state:v1';
/** Renova uma semana antes de vencer, como o Mercado Pago. */
const MARGEM_DE_RENOVACAO_MS = 7 * 24 * 60 * 60 * 1000;
/** A documentacao nao fixa `expires_in`; sem numero legivel, renova em 30 dias. */
const VALIDADE_PADRAO_S = 30 * 24 * 60 * 60;

export type OnlineRailProvider =
  typeof MERCADOPAGO_PROVIDER | typeof PAGBANK_PROVIDER;
export const ONLINE_RAIL_PROVIDERS: readonly OnlineRailProvider[] = [
  MERCADOPAGO_PROVIDER,
  PAGBANK_PROVIDER,
];

export type PagBankLinkFailure =
  | 'CONNECT_NOT_CONFIGURED'
  | 'STATE_INVALID'
  | 'STATE_STALE'
  | 'ACCOUNT_SUSPENDED'
  | 'EXCHANGE_REFUSED'
  | 'ACCOUNT_ALREADY_LINKED_ELSEWHERE'
  | 'IDENTITY_INVALID'
  | 'NOT_LINKED';

export class PagBankLinkError extends Error {
  readonly name = 'PagBankLinkError';
  constructor(
    readonly reason: PagBankLinkFailure,
    message: string,
  ) {
    super(message);
  }
}

interface ParDeTokens {
  accessToken: string;
  refreshToken: string;
}

interface RespostaDeToken extends ParDeTokens {
  accountId: string;
  expiresInSeconds: number;
}

export interface PagBankAccountStatus {
  /** O ambiente tem a aplicacao Connect configurada. Sem isso, sem botao. */
  configured: boolean;
  linked: boolean;
  /** Vinculada E com chave publica: pode cobrar cartao. */
  cardReady: boolean;
  /** E-mail e CPF/CNPJ conhecidos: pode emitir pedido. */
  identityReady: boolean;
  state:
    | 'NEVER_LINKED'
    | 'PENDING_AUTHORIZATION'
    | 'ACTIVE'
    | 'REVOKED'
    | 'SUSPENDED';
  accountPublicId: string | null;
  accountRef: string | null;
  environment: string | null;
  displayName: string | null;
  /** E-mail mascarado e CPF/CNPJ com os ultimos digitos, para conferencia. */
  accountEmailHint: string | null;
  accountTaxIdHint: string | null;
  authorizedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastErrorCode: string | null;
}

export interface OnlineRailSelection {
  pix: OnlineRailProvider;
  card: OnlineRailProvider;
}

function parsePar(plaintext: string): ParDeTokens | null {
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

/** So digitos, 11 (CPF) ou 14 (CNPJ). */
export function normalizarDocumento(valor: unknown): string | null {
  if (typeof valor !== 'string' && typeof valor !== 'number') return null;
  const digitos = String(valor).replace(/\D/g, '');
  return digitos.length === 11 || digitos.length === 14 ? digitos : null;
}

function normalizarEmail(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const email = valor.trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email) ? email : null;
}

function mascararEmail(email: string | null): string | null {
  if (!email) return null;
  const [usuario, dominio] = email.split('@');
  if (!usuario || !dominio) return null;
  return `${usuario.slice(0, 2)}***@${dominio}`;
}

function mascararDocumento(doc: string | null): string | null {
  if (!doc) return null;
  return `${doc.length === 14 ? 'CNPJ' : 'CPF'} ***${doc.slice(-4)}`;
}

/**
 * A identidade do titular, lida do cadastro da conta. O formato da resposta
 * de `GET /accounts/{id}` nao esta fixado na documentacao lida, entao a
 * leitura e tolerante e devolve nulo no que nao reconhecer — nulo leva a tela
 * a pedir o dado, nunca a inventar um.
 */
export function identidadeDoCadastro(body: unknown): {
  email: string | null;
  taxId: string | null;
  name: string | null;
} {
  if (!body || typeof body !== 'object') {
    return { email: null, taxId: null, name: null };
  }
  const corpo = body as Record<string, unknown>;
  const sub = (chave: string) =>
    corpo[chave] && typeof corpo[chave] === 'object'
      ? (corpo[chave] as Record<string, unknown>)
      : {};
  const empresa = sub('company');
  const pessoa = sub('person');
  const titular = sub('owner');
  const email = normalizarEmail(corpo.email ?? titular.email ?? pessoa.email);
  const taxId =
    normalizarDocumento(empresa.tax_id) ??
    normalizarDocumento(corpo.tax_id) ??
    normalizarDocumento(pessoa.tax_id) ??
    normalizarDocumento(titular.tax_id);
  const nomeBruto = empresa.name ?? corpo.name ?? pessoa.name ?? titular.name;
  const name =
    typeof nomeBruto === 'string' && nomeBruto.trim()
      ? nomeBruto.trim().slice(0, 80)
      : null;
  return { email, taxId, name };
}

@Injectable()
export class PagBankConnectService {
  private readonly logger = new Logger(PagBankConnectService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
    @Inject(MASTER_KEY_PROVIDER)
    private readonly keys: MasterKeyProvider,
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly http: IntegrationHttpTransport,
    private readonly tenantContext: TenantContextService,
  ) {}

  configured(): boolean {
    return Boolean(
      this.clientId() &&
      this.clientSecret() &&
      this.redirectUri() &&
      this.platformToken(),
    );
  }

  environment(): 'production' | 'sandbox' {
    const env =
      this.config.get<string>('PAGBANK_CONNECT_ENV', '') ||
      this.config.get<string>('PAGSEGURO_ENV', 'sandbox');
    return env === 'production' ? 'production' : 'sandbox';
  }

  /** URL de aviso declarada em todo pedido. Vazia = so a varredura. */
  notificationUrl(): string {
    const url = this.config.get<string>('PAGBANK_WEBHOOK_URL', '') ?? '';
    return url.startsWith('https://') ? url : '';
  }

  async beginLink(input: {
    tenantId: string;
    branchId: string;
    userId: string;
  }): Promise<{ authorizationUrl: string; accountPublicId: string }> {
    if (!this.configured()) {
      throw new PagBankLinkError(
        'CONNECT_NOT_CONFIGURED',
        'O vinculo com o PagBank ainda nao esta configurado neste ambiente.',
      );
    }
    const existente = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: PAGBANK_PROVIDER,
      },
      select: { status: true },
    });
    if (existente?.status === 'SUSPENDED') {
      throw new PagBankLinkError(
        'ACCOUNT_SUSPENDED',
        'O vinculo desta filial esta suspenso pelo MaWall. Fale com o suporte antes de refazer.',
      );
    }
    const conta = await this.prisma.paymentProviderAccount.upsert({
      where: {
        tenantId_branchId_provider: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          provider: PAGBANK_PROVIDER,
        },
      },
      create: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: PAGBANK_PROVIDER,
        status: 'PENDING_AUTHORIZATION',
        environment: this.environment(),
        createdBy: input.userId,
      },
      // Toca a linha para que um state emitido antes deixe de valer.
      update: { lastErrorCode: null },
      select: { publicId: true, updatedAt: true },
    });

    const url = new URL(
      this.environment() === 'production'
        ? AUTHORIZE_PRODUCTION
        : AUTHORIZE_SANDBOX,
    );
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', this.clientId());
    url.searchParams.set('redirect_uri', this.redirectUri());
    url.searchParams.set('scope', PAGBANK_SCOPES);
    url.searchParams.set(
      'state',
      this.signState(conta.publicId, conta.updatedAt, Date.now()),
    );
    return {
      authorizationUrl: url.toString(),
      accountPublicId: conta.publicId,
    };
  }

  /**
   * O `state`: `publicId` sem hifens (32) + instante em base 36 (9) + HMAC
   * (40). 81 caracteres alfanumericos, dentro do teto de 128 do PagBank.
   *
   * O HMAC cobre a VERSAO da linha (`updatedAt`): um state emitido antes de um
   * segundo clique em "Conectar" deixa de valer, como no Mercado Pago.
   */
  signState(publicId: string, updatedAt: Date, now: number): string {
    const id = publicId.replace(/-/g, '').toLowerCase();
    const instante = now.toString(36).padStart(9, '0');
    return `${id}${instante}${this.stateMac(id, instante, updatedAt)}`;
  }

  private stateMac(id: string, instante: string, updatedAt: Date): string {
    const chave = createHmac(
      'sha256',
      this.keys.keyFor(this.keys.currentVersion()),
    )
      .update(ROTULO_STATE)
      .digest();
    return createHmac('sha256', chave)
      .update(`${id}.${instante}.${updatedAt.toISOString()}`)
      .digest('hex')
      .slice(0, 40);
  }

  private parseState(
    state: string,
  ): {
    publicId: string;
    instante: string;
    mac: string;
    emitidoEm: number;
  } | null {
    if (!/^[0-9a-z]{81}$/.test(state)) return null;
    const id = state.slice(0, 32);
    const instante = state.slice(32, 41);
    const mac = state.slice(41);
    const emitidoEm = parseInt(instante, 36);
    if (!Number.isFinite(emitidoEm)) return null;
    const publicId = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
    return { publicId, instante, mac, emitidoEm };
  }

  async completeLink(input: { code: string; state: string }): Promise<{
    tenantId: string;
    branchId: string;
  }> {
    if (!this.configured()) {
      throw new PagBankLinkError(
        'CONNECT_NOT_CONFIGURED',
        'O vinculo com o PagBank ainda nao esta configurado neste ambiente.',
      );
    }
    const lido = this.parseState(input.state);
    const agora = Date.now();
    if (
      !lido ||
      lido.emitidoEm > agora + 60_000 ||
      agora - lido.emitidoEm > STATE_TTL_MS
    ) {
      throw new PagBankLinkError(
        'STATE_INVALID',
        'Autorizacao invalida ou expirada. Refaca o vinculo.',
      );
    }

    // Quem volta do PagBank nao tem sessao: a filial sai da LINHA que nos
    // criamos, encontrada pelo id publico e provada pelo HMAC abaixo.
    const alvo = await this.tenantContext.runWithSystemScope(
      {
        name: 'pagbank-connect-callback',
        owner: 'PagBankConnectService.completeLink',
        reason: 'Achar a filial dona do vinculo PagBank pelo state assinado',
      },
      () =>
        this.prisma.paymentProviderAccount.findFirst({
          where: { publicId: lido.publicId, provider: PAGBANK_PROVIDER },
          select: { tenantId: true, branchId: true },
        }),
    );
    if (!alvo) {
      throw new PagBankLinkError(
        'STATE_INVALID',
        'Autorizacao invalida ou expirada. Refaca o vinculo.',
      );
    }
    const { tenantId, branchId } = alvo;

    return this.tenantContext.runWithTenant(tenantId, async () => {
      const conta = await this.prisma.paymentProviderAccount.findFirst({
        where: { publicId: lido.publicId, tenantId, branchId },
        select: {
          id: true,
          updatedAt: true,
          status: true,
          credentialRef: true,
          accountEmail: true,
          accountTaxId: true,
        },
      });
      if (!conta) {
        throw new PagBankLinkError('STATE_INVALID', 'Vinculo nao encontrado.');
      }
      const esperado = Buffer.from(
        this.stateMac(
          lido.publicId.replace(/-/g, ''),
          lido.instante,
          conta.updatedAt,
        ),
      );
      const recebido = Buffer.from(lido.mac);
      if (
        esperado.length !== recebido.length ||
        !timingSafeEqual(esperado, recebido)
      ) {
        throw new PagBankLinkError(
          'STATE_STALE',
          'O vinculo mudou durante a autorizacao. Refaca a operacao.',
        );
      }
      if (conta.status === 'SUSPENDED') {
        throw new PagBankLinkError(
          'ACCOUNT_SUSPENDED',
          'O vinculo desta filial esta suspenso.',
        );
      }

      const tokens = await this.exchange('/oauth2/token', {
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: this.redirectUri(),
      });
      await this.assertAccountNotClaimedElsewhere(tokens.accountId, tenantId);

      const publicKey = await this.chavePublica(tokens.accessToken);
      const cadastro = await this.cadastro(
        tokens.accessToken,
        tokens.accountId,
      );

      const activated = await this.prisma.paymentProviderAccount.updateMany({
        where: {
          id: conta.id,
          tenantId,
          branchId,
          updatedAt: conta.updatedAt,
          credentialRef: conta.credentialRef,
        },
        data: {
          status: 'ACTIVE',
          credentialRef: this.selar(tokens, { tenantId, branchId }),
          externalAccountRef: tokens.accountId,
          credentialExpiresAt: new Date(
            Date.now() + tokens.expiresInSeconds * 1000,
          ),
          environment: this.environment(),
          publicKey,
          displayName: cadastro.name,
          // O que o lojista ja informou a mao nao e apagado por um cadastro
          // que o provedor nao devolveu.
          accountEmail: cadastro.email ?? conta.accountEmail,
          accountTaxId: cadastro.taxId ?? conta.accountTaxId,
          authorizedAt: new Date(),
          revokedAt: null,
          lastErrorCode: null,
        },
      });
      if (activated.count !== 1) {
        throw new PagBankLinkError(
          'STATE_STALE',
          'O vinculo mudou durante a autorizacao. Refaca a operacao.',
        );
      }
      return { tenantId, branchId };
    });
  }

  private async assertAccountNotClaimedElsewhere(
    accountId: string,
    tenantId: string,
  ): Promise<void> {
    const conflito = await this.tenantContext.runWithSystemScope(
      {
        name: 'pagbank-account-conflict-check',
        owner: 'PagBankConnectService.assertAccountNotClaimedElsewhere',
        reason:
          'Conferir se esta conta PagBank ja credita outro estabelecimento',
      },
      () =>
        this.prisma.paymentProviderAccount.findFirst({
          where: {
            provider: PAGBANK_PROVIDER,
            externalAccountRef: accountId,
            status: 'ACTIVE',
            tenantId: { not: tenantId },
          },
          select: { id: true },
        }),
    );
    if (conflito) {
      throw new PagBankLinkError(
        'ACCOUNT_ALREADY_LINKED_ELSEWHERE',
        'Esta conta PagBank ja esta vinculada a outro estabelecimento. Confira se voce entrou com a conta certa.',
      );
    }
  }

  /**
   * A CREDENCIAL VIVA da filial, renovada quando perto de vencer. `null` = nao
   * ha como cobrar (sem vinculo, revogado, cofre ilegivel, renovacao recusada);
   * jamais um token de outra conta.
   */
  async freshCredential(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<
    | { ok: true; credential: PagBankAccountCredential }
    | {
        ok: false;
        reason:
          'NO_ACCOUNT_LINKED' | 'ACCOUNT_REVOKED' | 'CREDENTIAL_UNREADABLE';
      }
  > {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: PAGBANK_PROVIDER,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        credentialRef: true,
        credentialExpiresAt: true,
        updatedAt: true,
        externalAccountRef: true,
        environment: true,
        publicKey: true,
        accountEmail: true,
        accountTaxId: true,
      },
    });
    if (!conta?.credentialRef || !conta.externalAccountRef) {
      return { ok: false, reason: 'NO_ACCOUNT_LINKED' };
    }
    let par: ParDeTokens | null;
    try {
      par = parsePar(
        await this.secrets.resolve(conta.credentialRef, this.escopo(scope)),
      );
    } catch {
      return { ok: false, reason: 'CREDENTIAL_UNREADABLE' };
    }
    if (!par) return { ok: false, reason: 'CREDENTIAL_UNREADABLE' };

    const montar = (accessToken: string): PagBankAccountCredential => ({
      accessToken,
      accountRef: conta.externalAccountRef as string,
      environment: conta.environment === 'sandbox' ? 'sandbox' : 'production',
      notificationUrl: this.notificationUrl(),
      accountEmail: conta.accountEmail,
      accountTaxId: conta.accountTaxId,
      publicKey: conta.publicKey,
    });

    const vence = conta.credentialExpiresAt?.getTime() ?? 0;
    if (vence - Date.now() > MARGEM_DE_RENOVACAO_MS) {
      return { ok: true, credential: montar(par.accessToken) };
    }

    let novos: RespostaDeToken;
    try {
      novos = await this.exchange('/oauth2/refresh', {
        grant_type: 'refresh_token',
        refresh_token: par.refreshToken,
      });
      if (novos.accountId !== conta.externalAccountRef) {
        throw new PagBankLinkError(
          'EXCHANGE_REFUSED',
          'A renovacao trocou a conta.',
        );
      }
    } catch {
      this.logger.warn(
        JSON.stringify({ event: 'pagbank_token_refresh_failed' }),
      );
      // Ainda dentro da validade: cobra com o token atual e tenta de novo depois.
      if (vence > Date.now())
        return { ok: true, credential: montar(par.accessToken) };
      await this.prisma.paymentProviderAccount.updateMany({
        where: {
          id: conta.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        data: { lastErrorCode: 'TOKEN_REFRESH_FAILED' },
      });
      return { ok: false, reason: 'ACCOUNT_REVOKED' };
    }

    const gravado = await this.prisma.paymentProviderAccount.updateMany({
      where: {
        id: conta.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: 'ACTIVE',
        credentialRef: conta.credentialRef,
        updatedAt: conta.updatedAt,
      },
      data: {
        credentialRef: this.selar(novos, scope),
        credentialExpiresAt: new Date(
          Date.now() + novos.expiresInSeconds * 1000,
        ),
        lastErrorCode: null,
      },
    });
    if (gravado.count !== 1) {
      // Outra requisicao renovou primeiro; o refresh antigo ja morreu, entao
      // a resposta certa e reler o que ela gravou.
      return this.freshCredential(scope);
    }
    return { ok: true, credential: montar(novos.accessToken) };
  }

  /** Resposta da tela: existe conta pronta, sem abrir cofre. */
  async readiness(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<{
    linked: boolean;
    publicKey: string | null;
    identityReady: boolean;
  }> {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: PAGBANK_PROVIDER,
        status: 'ACTIVE',
      },
      select: {
        credentialRef: true,
        externalAccountRef: true,
        publicKey: true,
        accountEmail: true,
        accountTaxId: true,
      },
    });
    const linked = Boolean(conta?.credentialRef && conta.externalAccountRef);
    return {
      linked,
      publicKey: linked ? (conta?.publicKey ?? null) : null,
      identityReady: Boolean(conta?.accountEmail && conta.accountTaxId),
    };
  }

  async status(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<PagBankAccountStatus> {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: PAGBANK_PROVIDER,
      },
      select: {
        publicId: true,
        status: true,
        externalAccountRef: true,
        environment: true,
        displayName: true,
        authorizedAt: true,
        credentialExpiresAt: true,
        revokedAt: true,
        lastErrorCode: true,
        publicKey: true,
        accountEmail: true,
        accountTaxId: true,
      },
    });
    const linked =
      conta?.status === 'ACTIVE' && Boolean(conta.externalAccountRef);
    return {
      configured: this.configured(),
      linked,
      cardReady: linked && Boolean(conta?.publicKey),
      identityReady: Boolean(conta?.accountEmail && conta.accountTaxId),
      state: conta?.status ?? 'NEVER_LINKED',
      accountPublicId: conta?.publicId ?? null,
      accountRef: conta?.externalAccountRef ?? null,
      environment: conta?.environment ?? null,
      displayName: conta?.displayName ?? null,
      accountEmailHint: mascararEmail(conta?.accountEmail ?? null),
      accountTaxIdHint: mascararDocumento(conta?.accountTaxId ?? null),
      authorizedAt: conta?.authorizedAt?.toISOString() ?? null,
      expiresAt: conta?.credentialExpiresAt?.toISOString() ?? null,
      revokedAt: conta?.revokedAt?.toISOString() ?? null,
      lastErrorCode: conta?.lastErrorCode ?? null,
    };
  }

  /** E-mail e CPF/CNPJ informados pelo lojista quando o cadastro nao veio. */
  async saveIdentity(
    scope: { tenantId: string; branchId: string },
    input: { email: string; taxId: string },
  ): Promise<void> {
    const email = normalizarEmail(input.email);
    const taxId = normalizarDocumento(input.taxId);
    if (!email || !taxId) {
      throw new PagBankLinkError(
        'IDENTITY_INVALID',
        'Informe um e-mail valido e um CPF (11 digitos) ou CNPJ (14 digitos).',
      );
    }
    const gravado = await this.prisma.paymentProviderAccount.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: PAGBANK_PROVIDER,
      },
      data: { accountEmail: email, accountTaxId: taxId },
    });
    if (gravado.count !== 1) {
      throw new PagBankLinkError(
        'NOT_LINKED',
        'Conecte a conta PagBank antes de informar os dados dela.',
      );
    }
  }

  async revoke(scope: {
    tenantId: string;
    branchId: string;
    reason: string;
  }): Promise<void> {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: PAGBANK_PROVIDER,
      },
      select: { credentialRef: true, status: true, authorizedAt: true },
    });
    if (!conta) return;
    if (conta.status === 'PENDING_AUTHORIZATION' && !conta.authorizedAt) {
      await this.prisma.paymentProviderAccount.deleteMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          provider: PAGBANK_PROVIDER,
          status: 'PENDING_AUTHORIZATION',
          authorizedAt: null,
        },
      });
      return;
    }
    // Melhor esforco no provedor: o vinculo local cai de qualquer jeito.
    if (conta.credentialRef) {
      try {
        const par = parsePar(
          await this.secrets.resolve(conta.credentialRef, this.escopo(scope)),
        );
        if (par) {
          await this.http.request({
            method: 'POST',
            url: `${this.apiBase()}/oauth2/revoke`,
            headers: this.platformHeaders(),
            body: JSON.stringify({
              token_type_hint: 'access_token',
              token: par.accessToken,
            }),
          });
        }
      } catch {
        this.logger.warn(
          JSON.stringify({ event: 'pagbank_revoke_remote_failed' }),
        );
      }
    }
    await this.prisma.paymentProviderAccount.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: PAGBANK_PROVIDER,
      },
      data: {
        status: 'REVOKED',
        credentialRef: null,
        credentialExpiresAt: null,
        revokedAt: new Date(),
        lastErrorCode: scope.reason.slice(0, 120),
      },
    });
    // A filial deixa de mandar cobranca nova para uma conta que nao existe mais.
    await this.prisma.branchSettings.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        publicOrderPixProvider: PAGBANK_PROVIDER,
      },
      data: { publicOrderPixProvider: MERCADOPAGO_PROVIDER },
    });
    await this.prisma.branchSettings.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        publicOrderCardProvider: PAGBANK_PROVIDER,
      },
      data: { publicOrderCardProvider: MERCADOPAGO_PROVIDER },
    });
  }

  // --- escolha por metodo --------------------------------------------------

  async selection(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<OnlineRailSelection> {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: { publicOrderPixProvider: true, publicOrderCardProvider: true },
    });
    return {
      pix:
        settings?.publicOrderPixProvider === PAGBANK_PROVIDER
          ? PAGBANK_PROVIDER
          : MERCADOPAGO_PROVIDER,
      card:
        settings?.publicOrderCardProvider === PAGBANK_PROVIDER
          ? PAGBANK_PROVIDER
          : MERCADOPAGO_PROVIDER,
    };
  }

  /**
   * Troca quem recebe Pix e/ou cartao. Escolher o PagBank exige o vinculo
   * ativo e, para cartao, a chave publica — a loja nunca anuncia um metodo
   * que nao consegue cobrar.
   */
  async saveSelection(
    scope: { tenantId: string; branchId: string },
    input: Partial<OnlineRailSelection>,
  ): Promise<OnlineRailSelection> {
    const precisaPagBank =
      input.pix === PAGBANK_PROVIDER || input.card === PAGBANK_PROVIDER;
    if (precisaPagBank) {
      const pronto = await this.readiness(scope);
      if (!pronto.linked) {
        throw new PagBankLinkError(
          'NOT_LINKED',
          'Conecte a conta PagBank antes de escolher o PagBank.',
        );
      }
      if (!pronto.identityReady) {
        throw new PagBankLinkError(
          'IDENTITY_INVALID',
          'Informe o e-mail e o CPF/CNPJ da conta PagBank antes de receber por ela.',
        );
      }
      if (input.card === PAGBANK_PROVIDER && !pronto.publicKey) {
        throw new PagBankLinkError(
          'NOT_LINKED',
          'A conta PagBank ainda nao tem a chave do cartao. Reconecte a conta.',
        );
      }
    }
    await this.prisma.branchSettings.updateMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      data: {
        ...(input.pix ? { publicOrderPixProvider: input.pix } : {}),
        ...(input.card ? { publicOrderCardProvider: input.card } : {}),
      },
    });
    return this.selection(scope);
  }

  // --- provedor ------------------------------------------------------------

  private async exchange(
    path: string,
    body: Record<string, string>,
  ): Promise<RespostaDeToken> {
    const response = await this.http.request({
      method: 'POST',
      url: `${this.apiBase()}${path}`,
      headers: this.platformHeaders(),
      body: JSON.stringify(body),
    });
    const corpo =
      response.body && typeof response.body === 'object'
        ? (response.body as Record<string, unknown>)
        : null;
    if (response.status < 200 || response.status >= 300 || !corpo) {
      this.logger.warn(
        JSON.stringify({
          event: 'pagbank_token_exchange_refused',
          status: response.status,
        }),
      );
      throw new PagBankLinkError(
        'EXCHANGE_REFUSED',
        `O PagBank recusou a autorizacao (HTTP ${response.status}).`,
      );
    }
    const accessToken = corpo.access_token;
    const refreshToken = corpo.refresh_token;
    const accountId = corpo.account_id;
    const expiraBruto = Number(corpo.expires_in);
    if (
      typeof accessToken !== 'string' ||
      !accessToken ||
      typeof refreshToken !== 'string' ||
      !refreshToken ||
      typeof accountId !== 'string' ||
      !accountId
    ) {
      throw new PagBankLinkError(
        'EXCHANGE_REFUSED',
        'Resposta de autorizacao do PagBank fora do contrato.',
      );
    }
    return {
      accessToken,
      refreshToken,
      accountId,
      expiresInSeconds:
        Number.isFinite(expiraBruto) && expiraBruto > 0
          ? expiraBruto
          : VALIDADE_PADRAO_S,
    };
  }

  /** Cria (ou rele) a chave publica de cartao da conta do lojista. */
  private async chavePublica(accessToken: string): Promise<string | null> {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    const ler = (body: unknown): string | null => {
      const chave =
        body && typeof body === 'object'
          ? (body as Record<string, unknown>).public_key
          : null;
      return typeof chave === 'string' && chave.length > 100 ? chave : null;
    };
    try {
      const criada = await this.http.request({
        method: 'POST',
        url: `${this.apiBase()}/public-keys`,
        headers,
        body: JSON.stringify({ type: 'card' }),
      });
      const chave = criada.status < 300 ? ler(criada.body) : null;
      if (chave) return chave;
      const existente = await this.http.request({
        method: 'GET',
        url: `${this.apiBase()}/public-keys/card`,
        headers,
      });
      return existente.status < 300 ? ler(existente.body) : null;
    } catch {
      this.logger.warn(JSON.stringify({ event: 'pagbank_public_key_failed' }));
      return null;
    }
  }

  private async cadastro(
    accessToken: string,
    accountId: string,
  ): Promise<{
    email: string | null;
    taxId: string | null;
    name: string | null;
  }> {
    try {
      const response = await this.http.request({
        method: 'GET',
        url: `${this.apiBase()}/accounts/${encodeURIComponent(accountId)}`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      });
      if (response.status < 200 || response.status >= 300) {
        return { email: null, taxId: null, name: null };
      }
      return identidadeDoCadastro(response.body);
    } catch {
      return { email: null, taxId: null, name: null };
    }
  }

  private selar(
    par: ParDeTokens,
    scope: { tenantId: string; branchId: string },
  ): string {
    return this.secrets.sealScoped(
      JSON.stringify({
        accessToken: par.accessToken,
        refreshToken: par.refreshToken,
      }),
      this.escopo(scope),
    );
  }

  private escopo(scope: { tenantId: string; branchId: string }) {
    return {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      provider: PAGBANK_PROVIDER,
    };
  }

  private platformHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.platformToken()}`,
      X_CLIENT_ID: this.clientId(),
      X_CLIENT_SECRET: this.clientSecret(),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  private apiBase(): string {
    return this.environment() === 'production' ? API_PRODUCTION : API_SANDBOX;
  }

  private clientId(): string {
    return this.config.get<string>('PAGBANK_CONNECT_CLIENT_ID', '') ?? '';
  }

  private clientSecret(): string {
    return this.config.get<string>('PAGBANK_CONNECT_CLIENT_SECRET', '') ?? '';
  }

  private redirectUri(): string {
    return this.config.get<string>('PAGBANK_CONNECT_REDIRECT_URI', '') ?? '';
  }

  /** O token da conta PagBank da PLATAFORMA, dona da aplicacao Connect. */
  private platformToken(): string {
    return (
      this.config.get<string>('PAGBANK_PLATFORM_TOKEN', '') ||
      this.config.get<string>('PAGSEGURO_TOKEN', '') ||
      ''
    );
  }
}
