import { inspect } from 'node:util';
import { IntegrationAdapterError } from '../../integrations/contracts/integration-adapter';
import type {
  FiscalDocumentStatus,
  FiscalSefazEnvironment,
} from '../documents/fiscal-document.vocabulary';
import type { FocusNfceBody } from './nfce-payload';

/**
 * A PORTA DO EMISSOR DA NOTA (nota fiscal, passo F3): o que o MaWall pede a
 * Focus NFe, e o que volta, nas palavras da casa.
 *
 * Uma conta do MaWall na Focus para todos os restaurantes (D2): o "Token
 * Master" cadastra a empresa de cada filial (so em producao, a API de
 * empresas nao existe na homologacao), e cada empresa tem o seu token para
 * emitir, um por ambiente da SEFAZ. Os tokens vem de quem chama (variavel de
 * ambiente ou cofre); a porta nunca os guarda, e eles nunca aparecem em
 * mensagem, log ou `JSON.stringify` do que ela devolve.
 *
 * Contrato lido em 15 e 16/10/2026 (docs/design/nota-fiscal/
 * focus-nfce-contrato.md, doc.focusnfe.com.br): emissao SINCRONA com `ref`,
 * consulta, cancelamento em 30 min com justificativa, e erros
 * `{codigo, mensagem, erros?}` (o 401 vem em HTML, sem codigo).
 *
 * Trocar de emissor (D2, riscos) e escrever outro adaptador desta porta.
 */

/** O token de UMA empresa, ou o Token Master da conta. */
export type FocusNfeCredential = { token: string };

/**
 * Cada recusa tem um destes `kind`. Nenhum erro de rede, de corpo ou de HTTP
 * sai cru do adaptador:
 *  - `INVALID_REQUEST`: 400/415, o corpo ou o parametro esta errado (defeito
 *    nosso ou dado da conta); nao adianta repetir igual;
 *  - `UNAUTHORIZED`: 401, token recusado;
 *  - `FORBIDDEN`: 403 ou 422 `permissao_negada`, o token nao responde por
 *    este CNPJ;
 *  - `NOT_FOUND`: 404 (`nfce_nao_encontrada`);
 *  - `ALREADY_PROCESSED`: 422 `already_processed`, a nota ja foi autorizada
 *    (na emissao) ou cancelada (no cancelamento). E o caminho idempotente do
 *    reenvio do mesmo `ref`, e o adaptador ja CONSULTA a nota e devolve o
 *    retrato (`issueNfce` devolve o retrato autorizado; `cancelNfce`, o
 *    cancelado). So escapa quando essa consulta falha, e entao e REPETIVEL:
 *    a nota existe na SEFAZ, e um `retryable = false` faria o
 *    `partnerDefinitelyRefused` da casa ler "recusada" e abrir uma segunda
 *    nota para a mesma venda;
 *  - `PENDING_OPERATION`: 422 `pending_operation`, a nota ainda esta em
 *    processamento: consulte depois;
 *  - `NOT_AUTHORIZED`: 422 `nfe_nao_autorizada`, so a autorizada cancela;
 *  - `NOT_CONFIGURED`: 422 `empresa_nao_configurada` /
 *    `ambiente_nao_configurado`, a empresa na Focus nao esta pronta;
 *  - `CERTIFICATE_REJECTED`: 422 no campo do certificado (senha errada,
 *    vencido, de outro CNPJ);
 *  - `VALIDATION`: outro 422 (`erro_validacao`, `erro_validacao_schema`);
 *  - `RATE_LIMITED`: 429;
 *  - `TRANSIENT`: 5xx, ou a falha de rede que comprovadamente nao saiu;
 *  - `UNKNOWN_OUTCOME`: o pedido saiu e a resposta nao veio ou veio ilegivel.
 *    Repetir com o MESMO `ref` e seguro: a Focus responde a nota que existe.
 */
export const FOCUS_NFE_ERROR_KINDS = Object.freeze([
  'INVALID_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'ALREADY_PROCESSED',
  'PENDING_OPERATION',
  'NOT_AUTHORIZED',
  'NOT_CONFIGURED',
  'CERTIFICATE_REJECTED',
  'VALIDATION',
  'RATE_LIMITED',
  'TRANSIENT',
  'UNKNOWN_OUTCOME',
] as const);

export type FocusNfeErrorKind = (typeof FOCUS_NFE_ERROR_KINDS)[number];

/**
 * Os `kind` em que repetir (o mesmo pedido) faz sentido. Fora daqui fica so a
 * recusa que prova que nada existe do outro lado: e o que o
 * `partnerDefinitelyRefused` da casa le no `retryable = false`.
 */
const RETRYABLE: ReadonlySet<FocusNfeErrorKind> = new Set([
  'ALREADY_PROCESSED',
  'PENDING_OPERATION',
  'RATE_LIMITED',
  'TRANSIENT',
  'UNKNOWN_OUTCOME',
]);

/**
 * Por que o adaptador chegou ao `kind`:
 *  - `HTTP`: o status (e o codigo) da resposta;
 *  - `TRANSPORT`: a rede falhou (prazo, conexao, disjuntor);
 *  - `MALFORMED`: resposta 2xx fora do contrato;
 *  - `UNKNOWN_STATUS`: situacao da nota fora do mapa;
 *  - `PREFLIGHT`: recusado antes da rede (ref, token ou corpo invalido).
 */
export type FocusNfeErrorOrigin =
  'HTTP' | 'TRANSPORT' | 'MALFORMED' | 'UNKNOWN_STATUS' | 'PREFLIGHT';

export type FocusNfeErrorDetail = {
  httpStatus?: number | null;
  /** `codigo` da Focus ja sanitizado (`[a-z0-9_]`), nunca a `mensagem`. */
  providerCode?: string | null;
  /** Os `campo` de `erros[]`, sanitizados: ONDE, nunca o valor. */
  fields?: string[];
  origin?: FocusNfeErrorOrigin;
  neverDispatched?: boolean;
};

export class FocusNfeError extends IntegrationAdapterError {
  readonly providerCode: string | null;
  readonly fields: readonly string[];
  readonly origin: FocusNfeErrorOrigin | null;

  constructor(
    readonly kind: FocusNfeErrorKind,
    detail: FocusNfeErrorDetail = {},
  ) {
    super(
      `FOCUS_NFE_${kind}`,
      FocusNfeError.message(kind, detail),
      RETRYABLE.has(kind),
      detail.neverDispatched ?? false,
    );
    this.name = 'FocusNfeError';
    if (typeof detail.httpStatus === 'number') {
      this.httpStatus = detail.httpStatus;
    }
    this.providerCode = detail.providerCode ?? null;
    this.fields = Object.freeze([...(detail.fields ?? [])]);
    this.origin = detail.origin ?? null;
  }

  /**
   * So o que o adaptador produziu: status, codigo sanitizado e origem. Nunca o
   * corpo do provedor (pode ecoar CPF), nunca o token, nunca o certificado.
   */
  private static message(
    kind: FocusNfeErrorKind,
    detail: FocusNfeErrorDetail,
  ): string {
    const parts = [`Focus NFe: ${kind}`];
    if (typeof detail.httpStatus === 'number') {
      parts.push(`HTTP ${detail.httpStatus}`);
    }
    if (detail.providerCode) parts.push(detail.providerCode);
    if (detail.origin) parts.push(detail.origin);
    return parts.join(' / ');
  }
}

/**
 * A situacao da nota, na palavra do documento fiscal (F2). A Focus diz
 * `autorizado`, `erro_autorizacao`, `denegado`, `cancelado` e
 * `processando_autorizacao`; a autorizada em contingencia ainda nao
 * efetivada e `CONTINGENCY`.
 */
export type FocusNfceStatus = Extract<
  FiscalDocumentStatus,
  | 'AUTHORIZED'
  | 'REJECTED'
  | 'DENIED'
  | 'CANCELLED'
  | 'PROCESSING'
  | 'CONTINGENCY'
>;

export type FocusNfceSnapshot = {
  ref: string;
  status: FocusNfceStatus;
  /** `status_sefaz` (100, 391, 704...), so digitos. */
  sefazStatus: string | null;
  /** `mensagem_sefaz`, texto do catalogo da SEFAZ, ate 500 caracteres. */
  sefazMessage: string | null;
  /** 44 digitos, sem o prefixo `NFe`. */
  accessKey: string | null;
  number: number | null;
  series: number | null;
  /** Protocolo de autorizacao (ou do cancelamento, na cancelada). */
  protocol: string | null;
  /** Enderecos absolutos na Focus (o caminho relativo ja resolvido). */
  xmlUrl: string | null;
  danfeUrl: string | null;
  cancellationXmlUrl: string | null;
  qrCodeUrl: string | null;
  consultUrl: string | null;
  contingency: { offline: boolean; confirmed: boolean };
  /** `erros[].campo` da rejeicao, sanitizados. */
  rejectionFields: string[];
};

export type FocusNfceCancelSnapshot = {
  ref: string;
  status: 'CANCELLED' | 'CANCEL_REJECTED';
  sefazStatus: string | null;
  sefazMessage: string | null;
  cancellationXmlUrl: string | null;
  protocol: string | null;
};

/**
 * Os tokens que a Focus devolve no cadastro da empresa. Segredo: quem chama
 * os leva para o cofre. `toJSON` e o `inspect` escondem o valor, para que um
 * log descuidado do retrato da empresa nunca carregue o token.
 */
export class FocusCompanyTokens {
  constructor(
    readonly production: string | null,
    readonly homologation: string | null,
  ) {}

  toJSON() {
    return {
      production: this.production ? '[REDACTED]' : null,
      homologation: this.homologation ? '[REDACTED]' : null,
    };
  }

  [inspect.custom]() {
    return `FocusCompanyTokens ${JSON.stringify(this.toJSON())}`;
  }
}

export type FocusCompanySnapshot = {
  /**
   * Id da empresa na Focus (`issuerCompanyRef` do perfil fiscal). Nulo so na
   * simulacao (`dryRun`), em que nada e criado.
   */
  id: string | null;
  /** A resposta e de uma simulacao (`dry_run=1`): nada foi gravado. */
  dryRun: boolean;
  cnpj: string | null;
  certificateValidFrom: string | null;
  certificateValidUntil: string | null;
  certificateCnpj: string | null;
  tokens: FocusCompanyTokens;
};

/** O corpo da empresa (`buildFocusCompanyBody`); carrega certificado e senha. */
export type FocusCompanyBody = Record<string, string | number | boolean>;

export type FocusNfeEnvironment = FiscalSefazEnvironment;

export type FocusNumberVoidRequest = {
  cnpj: string;
  series: number;
  firstNumber: number;
  lastNumber: number;
  reason: string;
};
export type FocusNumberVoidSnapshot = {
  cnpj: string;
  model: number;
  series: number;
  firstNumber: number;
  lastNumber: number;
  status: 'AUTHORIZED' | 'REJECTED';
  sefazStatus: string | null;
  protocol: string | null;
  xmlUrl: string | null;
};

export type FocusCompanyLookup = {
  cnpj: string;
  legalName: string | null;
  tradeName: string | null;
  addressPostalCode: string | null;
  addressStreet: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  addressDistrict: string | null;
  cityName: string | null;
  cityIbgeCode: string | null;
  state: string | null;
  stateRegistration: string | null;
};

/** O que o resto do MaWall pede ao emissor. */
export interface FiscalIssuerPort {
  voidNfceNumbers(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    input: FocusNumberVoidRequest,
  ): Promise<FocusNumberVoidSnapshot>;
  listNfceNumberVoids(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    input: Omit<FocusNumberVoidRequest, 'reason'> & { year: number },
  ): Promise<FocusNumberVoidSnapshot[]>;
  lookupCnpj(
    master: FocusNfeCredential,
    cnpj: string,
  ): Promise<FocusCompanyLookup>;
  createCompany(
    master: FocusNfeCredential,
    body: FocusCompanyBody,
    options: { dryRun: boolean },
  ): Promise<FocusCompanySnapshot>;
  updateCompany(
    master: FocusNfeCredential,
    companyId: string,
    body: FocusCompanyBody,
    options: { dryRun: boolean },
  ): Promise<FocusCompanySnapshot>;
  getCompany(
    master: FocusNfeCredential,
    companyId: string,
  ): Promise<FocusCompanySnapshot>;
  issueNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
    body: FocusNfceBody,
  ): Promise<FocusNfceSnapshot>;
  getNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
  ): Promise<FocusNfceSnapshot>;
  cancelNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
    justification: string,
  ): Promise<FocusNfceCancelSnapshot>;
  /** Solicita o envio pelo provedor; a entrega de email e assincrona. */
  emailNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
    emails: string[],
  ): Promise<void>;
  /**
   * O XML autorizado (ou o do cancelamento), pelo endereco que o retrato da
   * nota trouxe (`xmlUrl`). So no host da Focus do ambiente: o token nunca
   * vai para outro endereco. Devolve os bytes como vieram, para o
   * armazenamento privado (F2) calcular o hash.
   */
  downloadXml(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    url: string,
  ): Promise<Buffer>;
}
