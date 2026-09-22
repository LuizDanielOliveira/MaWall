import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * O `state` DO OAUTH — o que impede o dinheiro de uma loja cair na conta de
 * outra pessoa.
 *
 * O ataque que este arquivo existe para tornar impossivel nao e obvio, entao
 * vale escreve-lo. O fluxo tem tres partes: nosso servidor manda o lojista para
 * a tela do Mercado Pago, ele autoriza, e o Mercado Pago devolve um `code` ao
 * nosso callback. O callback e uma rota PUBLICA — quem volta da tela do
 * provedor nao carrega prova de identidade nossa.
 *
 * Sem um `state` autenticado, qualquer um poderia chamar nosso callback com um
 * `code` proprio e o identificador da filial de OUTRA pessoa. O sistema
 * vincularia a conta Mercado Pago DO ATACANTE a filial da vitima, e a partir
 * dali toda venda daquele restaurante creditaria a conta do atacante. O lojista
 * nao veria nada de errado: o QR nasce, o cliente paga, a comanda fecha.
 *
 * A defesa e que o `state` so pode ser produzido por quem ja estava autenticado
 * na filial. Ele carrega o id da linha `PaymentProviderAccount` recem-criada, um
 * nonce e um vencimento, tudo assinado com HMAC. O callback nao aceita nenhum
 * identificador de filial vindo da URL: o unico caminho para saber QUAL filial
 * esta sendo vinculada e abrir o state assinado.
 *
 * SEPARACAO DE DOMINIO. A chave de assinatura e DERIVADA da chave mestra por um
 * rotulo, e nunca e a chave mestra. O repositorio ja tem essa disciplina escrita
 * como regra de boot: `PUBLIC_STORE_TOKEN_SECRET` nao pode ser igual a
 * `SECRETS_MASTER_KEY` porque "sao dominios de confianca diferentes". O state
 * viaja pelo navegador do lojista, entao esta do lado de fora — derivar com
 * rotulo da a mesma separacao sem inventar mais uma variavel de ambiente para
 * alguem esquecer de definir.
 */

const ROTULO_DERIVACAO = 'mercadopago-oauth-state:v1';

/** Janela de vida do state. Vinculo e um clique; 15 minutos sobra. */
export const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

export type MercadoPagoOAuthEnvironment = 'production' | 'sandbox';

export interface OAuthStatePayload {
  /** `PaymentProviderAccount.id` da linha criada em PENDING_AUTHORIZATION. */
  accountId: string;
  tenantId: string;
  branchId: string;
  environment: MercadoPagoOAuthEnvironment;
  /** Versao da conta ao iniciar. Ausente apenas nos states anteriores ao deploy. */
  accountUpdatedAt?: string;
  /** Epoch em ms. Depois disso o state nao vale mais. */
  expiresAt: number;
  /** Impede que dois vinculos da mesma filial gerem o mesmo state. */
  nonce: string;
}

export type OAuthStateRejection = 'MALFORMED' | 'BAD_SIGNATURE' | 'EXPIRED';

export type OAuthStateVerdict =
  | { ok: true; payload: OAuthStatePayload }
  | { ok: false; reason: OAuthStateRejection };

/**
 * Deriva a chave de assinatura. Um HMAC da chave mestra sob um rotulo fixo:
 * conhecer o state assinado nao da nenhuma informacao sobre a chave mestra, e
 * um eventual vazamento desta chave derivada nao alcanca nenhum segredo selado.
 */
export function deriveStateKey(masterKey: Buffer): Buffer {
  return createHmac('sha256', masterKey).update(ROTULO_DERIVACAO).digest();
}

function assinar(key: Buffer, corpo: string): string {
  return createHmac('sha256', key).update(corpo, 'utf8').digest('base64url');
}

export function signOAuthState(
  key: Buffer,
  input: Omit<OAuthStatePayload, 'nonce' | 'expiresAt' | 'environment'> & {
    now: number;
    environment?: MercadoPagoOAuthEnvironment;
  },
): { state: string; payload: OAuthStatePayload } {
  const payload: OAuthStatePayload = {
    accountId: input.accountId,
    tenantId: input.tenantId,
    branchId: input.branchId,
    environment: input.environment ?? 'production',
    ...(input.accountUpdatedAt
      ? { accountUpdatedAt: input.accountUpdatedAt }
      : {}),
    expiresAt: input.now + OAUTH_STATE_TTL_MS,
    nonce: randomBytes(16).toString('base64url'),
  };
  const corpo = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  return { state: `${corpo}.${assinar(key, corpo)}`, payload };
}

export function verifyOAuthState(
  key: Buffer,
  state: string | undefined | null,
  now: number,
): OAuthStateVerdict {
  if (typeof state !== 'string' || !state.includes('.')) {
    return { ok: false, reason: 'MALFORMED' };
  }
  const corte = state.lastIndexOf('.');
  const corpo = state.slice(0, corte);
  const apresentada = state.slice(corte + 1);
  if (!corpo || !apresentada) return { ok: false, reason: 'MALFORMED' };

  /*
   * ASSINATURA ANTES DE PARSE, sempre.
   *
   * Inverter a ordem entrega o parser de JSON a qualquer um na internet e, pior,
   * faz o servidor gastar trabalho decidindo se um corpo forjado tem forma antes
   * de saber se ele tem origem. Aqui o que nao foi assinado por nos nunca chega
   * a virar objeto.
   */
  const esperada = Buffer.from(assinar(key, corpo), 'utf8');
  const recebida = Buffer.from(apresentada, 'utf8');
  if (
    recebida.length !== esperada.length ||
    !timingSafeEqual(recebida, esperada)
  ) {
    return { ok: false, reason: 'BAD_SIGNATURE' };
  }

  let payload: OAuthStatePayload;
  try {
    const bruto: unknown = JSON.parse(
      Buffer.from(corpo, 'base64url').toString('utf8'),
    );
    if (!bruto || typeof bruto !== 'object') {
      return { ok: false, reason: 'MALFORMED' };
    }
    const {
      accountId,
      tenantId,
      branchId,
      expiresAt,
      nonce,
      environment,
      accountUpdatedAt,
    } = bruto as Record<string, unknown>;
    if (
      typeof accountId !== 'string' ||
      typeof tenantId !== 'string' ||
      typeof branchId !== 'string' ||
      typeof nonce !== 'string' ||
      typeof expiresAt !== 'number' ||
      !Number.isFinite(expiresAt) ||
      (environment !== undefined &&
        environment !== 'production' &&
        environment !== 'sandbox') ||
      (accountUpdatedAt !== undefined &&
        (typeof accountUpdatedAt !== 'string' ||
          !Number.isFinite(Date.parse(accountUpdatedAt)) ||
          new Date(accountUpdatedAt).toISOString() !== accountUpdatedAt)) ||
      !accountId ||
      !tenantId ||
      !branchId
    ) {
      return { ok: false, reason: 'MALFORMED' };
    }
    payload = {
      accountId,
      tenantId,
      branchId,
      expiresAt,
      nonce,
      environment: environment ?? 'production',
      ...(typeof accountUpdatedAt === 'string' ? { accountUpdatedAt } : {}),
    };
  } catch {
    return { ok: false, reason: 'MALFORMED' };
  }

  if (payload.expiresAt <= now) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, payload };
}
