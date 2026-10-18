import {
  requestNeverDispatched,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../../integrations/contracts/integration-adapter';
import { isFocusRef } from '../documents/fiscal-document-keys';
import {
  isValidCnpj,
  missingProfileFields,
  normalizeCnpj,
  type FiscalProfileFields,
} from '../fiscal-profile-rules';
import { nfceText } from './nfce-format';
import type { FocusNfceBody } from './nfce-payload';
import {
  FocusCompanyTokens,
  FocusNfeError,
  type FiscalIssuerPort,
  type FocusCompanyBody,
  type FocusCompanyLookup,
  type FocusCompanySnapshot,
  type FocusNfceCancelSnapshot,
  type FocusNfceSnapshot,
  type FocusNfceStatus,
  type FocusNfeCredential,
  type FocusNfeEnvironment,
  type FocusNfeErrorKind,
  type FocusNumberVoidRequest,
  type FocusNumberVoidSnapshot,
} from './focus-nfe.port';

/**
 * O ADAPTADOR DA FOCUS NFe (nota fiscal, passo F3).
 *
 * Escrito pela referencia publica (doc.focusnfe.com.br, lida em 15 e
 * 16/10/2026; `docs/design/nota-fiscal/focus-nfce-contrato.md`) e provado
 * com transporte falso e goldens em `test/fixtures/providers/focus-nfe/`. A
 * prova contra a Focus e a SEFAZ e no fim, com o dono (T1-T4).
 *
 * Autenticacao: HTTP Basic, usuario = token, senha vazia. O token so existe no
 * cabecalho `Authorization`: nunca na URL, na mensagem de erro ou no retrato.
 * O corpo da empresa carrega o certificado A1 e a senha EM MEMORIA (F6): ele
 * vai para o fio e para mais lugar nenhum.
 *
 * O corpo do provedor nunca e ecoado: do erro sai o `codigo` sanitizado e os
 * nomes de `campo`; da nota sai o retrato lido campo a campo.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export const FOCUS_NFE_PRODUCTION_HOST = 'https://api.focusnfe.com.br';
export const FOCUS_NFE_HOMOLOGATION_HOST =
  'https://homologacao.focusnfe.com.br';

/**
 * Prazos. A emissao e o cancelamento sao sincronos com a SEFAZ e podem
 * demorar mais que o teto geral de 10 s; o prazo estourado vira
 * `UNKNOWN_OUTCOME`, e o reenvio do mesmo `ref` e seguro.
 */
const ISSUE_TIMEOUT_MS = 30_000;
const READ_TIMEOUT_MS = 15_000;
/** O teto do XML guardado (`FISCAL_XML_MAX_BYTES`, 1 MiB). */
const XML_MAX_BYTES = 1024 * 1024;

/** Codigo de erro do provedor que pode ir para log e mensagem. */
const PROVIDER_CODE = /^[a-z0-9_]{1,80}$/u;
/** Nome de campo (`items[0].cfop`, `arquivo_certificado_base64`). */
const FIELD_NAME = /^[a-z0-9_.[\]]{1,80}$/u;
/** Token: o que a Focus emite, letras e numeros; nada que quebre o Basic. */
const TOKEN = /^[A-Za-z0-9_-]{8,200}$/u;
const COMPANY_ID = /^[0-9]{1,18}$/u;
const ACCESS_KEY = /^[0-9]{44}$/u;

/** Os campos de certificado no cadastro da empresa (o 422 aponta um deles). */
const CERTIFICATE_FIELDS = new Set([
  'arquivo_certificado_base64',
  'senha_certificado',
]);

/** A justificativa do cancelamento: 15 a 255 caracteres (referencia). */
const JUSTIFICATION_MIN = 15;
const JUSTIFICATION_MAX = 255;

function hostFor(environment: FocusNfeEnvironment) {
  return environment === 'PRODUCAO'
    ? FOCUS_NFE_PRODUCTION_HOST
    : FOCUS_NFE_HOMOLOGATION_HOST;
}

function preflight(kind: FocusNfeErrorKind, fields: string[] = []) {
  return new FocusNfeError(kind, {
    origin: 'PREFLIGHT',
    neverDispatched: true,
    fields,
  });
}

function authorization(credential: FocusNfeCredential) {
  const token = credential?.token;
  if (typeof token !== 'string' || !TOKEN.test(token)) {
    throw preflight('UNAUTHORIZED');
  }
  return `Basic ${Buffer.from(`${token}:`, 'utf8').toString('base64')}`;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, max = 255): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return nfceText(value, max);
}

function integer(value: unknown): number | null {
  const raw = typeof value === 'number' ? String(value) : text(value, 20);
  if (raw === null || !/^[0-9]{1,15}$/u.test(raw)) return null;
  return Number(raw);
}

function digits(value: unknown, max: number): string | null {
  // Identificadores longos precisam vir como texto: Number ja pode ter
  // arredondado um protocolo de 17 posicoes antes de chegar ao parser.
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  const raw = text(value, max + 1);
  return raw !== null && new RegExp(`^[0-9]{1,${max}}$`, 'u').test(raw)
    ? raw
    : null;
}

/** O `caminho_*` relativo vira endereco absoluto no host do ambiente. */
function focusUrl(value: unknown, host: string): string | null {
  const raw = text(value, 1024);
  if (raw === null) return null;
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    const url = `${host}${raw}`;
    return url.length <= 1024 ? url : null;
  }
  return absoluteUrl(raw);
}

/** QR e consulta sao enderecos da SEFAZ (alguns ainda em http). */
function absoluteUrl(value: unknown): string | null {
  const raw = text(value, 1024);
  if (raw === null) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? raw : null;
  } catch {
    return null;
  }
}

function fieldsOf(body: Record<string, unknown> | null): string[] {
  const errors = Array.isArray(body?.erros) ? body.erros : [];
  const fields = new Set<string>();
  for (const entry of errors.slice(0, 50)) {
    const campo = object(entry)?.campo;
    if (typeof campo === 'string' && FIELD_NAME.test(campo)) fields.add(campo);
  }
  return [...fields].slice(0, 20);
}

function providerCodeOf(body: Record<string, unknown> | null) {
  const code = body?.codigo;
  return typeof code === 'string' && PROVIDER_CODE.test(code) ? code : null;
}

/**
 * A RECUSA, pelo status e pelo `codigo`. O 401 vem em HTML e sem codigo: o
 * status decide sozinho.
 */
export function classifyFocusRefusal(response: HttpResponse): FocusNfeError {
  const body = object(response.body);
  const providerCode = providerCodeOf(body);
  const fields = fieldsOf(body);
  const status = response.status;
  const detail = {
    httpStatus: status,
    providerCode,
    fields,
    origin: 'HTTP' as const,
  };
  if (status === 401) return new FocusNfeError('UNAUTHORIZED', detail);
  if (status === 403) return new FocusNfeError('FORBIDDEN', detail);
  if (status === 404) return new FocusNfeError('NOT_FOUND', detail);
  if (status === 429) return new FocusNfeError('RATE_LIMITED', detail);
  if (status === 422) {
    switch (providerCode) {
      case 'already_processed':
        return new FocusNfeError('ALREADY_PROCESSED', detail);
      case 'pending_operation':
        return new FocusNfeError('PENDING_OPERATION', detail);
      case 'nfe_nao_autorizada':
        return new FocusNfeError('NOT_AUTHORIZED', detail);
      case 'permissao_negada':
        return new FocusNfeError('FORBIDDEN', detail);
      case 'empresa_nao_configurada':
      case 'ambiente_nao_configurado':
        return new FocusNfeError('NOT_CONFIGURED', detail);
      default:
        return fields.some((field) => CERTIFICATE_FIELDS.has(field))
          ? new FocusNfeError('CERTIFICATE_REJECTED', detail)
          : new FocusNfeError('VALIDATION', detail);
    }
  }
  if (status >= 500) return new FocusNfeError('TRANSIENT', detail);
  // 400, 415 e qualquer outro 4xx: o pedido como esta nao passa.
  return new FocusNfeError('INVALID_REQUEST', detail);
}

const NFCE_STATUS: ReadonlyMap<string, FocusNfceStatus> = new Map([
  ['autorizado', 'AUTHORIZED'],
  ['erro_autorizacao', 'REJECTED'],
  ['denegado', 'DENIED'],
  ['cancelado', 'CANCELLED'],
  ['processando_autorizacao', 'PROCESSING'],
]);

/**
 * Le o retrato da nota. Situacao fora do mapa derruba a leitura
 * (`UNKNOWN_OUTCOME`): inventar "rejeitada" ou "autorizada" seria pior que
 * consultar de novo.
 */
export function readNfceSnapshot(
  raw: unknown,
  expectedRef: string,
  host: string,
  httpStatus: number,
): FocusNfceSnapshot {
  const body = object(raw);
  const providerStatus = typeof body?.status === 'string' ? body.status : '';
  const mapped = NFCE_STATUS.get(providerStatus);
  if (!body || !mapped) {
    throw new FocusNfeError('UNKNOWN_OUTCOME', {
      httpStatus,
      origin: body ? 'UNKNOWN_STATUS' : 'MALFORMED',
    });
  }
  // O `ref` que volta tem de ser o que foi: outra nota no retrato e defeito.
  if (body.ref !== undefined && body.ref !== expectedRef) {
    throw new FocusNfeError('UNKNOWN_OUTCOME', {
      httpStatus,
      origin: 'MALFORMED',
    });
  }
  const offline = body.contingencia_offline === true;
  const confirmed = body.contingencia_offline_efetivada === true;
  const status: FocusNfceStatus =
    mapped === 'AUTHORIZED' && offline && !confirmed ? 'CONTINGENCY' : mapped;
  const key = text(body.chave_nfe, 60)?.replace(/^NFe/u, '') ?? null;
  return {
    ref: expectedRef,
    status,
    sefazStatus: digits(body.status_sefaz, 4),
    sefazMessage: text(body.mensagem_sefaz, 500),
    accessKey: key !== null && ACCESS_KEY.test(key) ? key : null,
    number: integer(body.numero),
    series: integer(body.serie),
    protocol:
      digits(body.numero_protocolo, 20) ??
      digits(body.protocolo, 20) ??
      digits(object(body.protocolo_nota_fiscal)?.numero_protocolo, 20),
    xmlUrl: focusUrl(body.caminho_xml_nota_fiscal, host),
    danfeUrl: focusUrl(body.caminho_danfe, host),
    cancellationXmlUrl: focusUrl(body.caminho_xml_cancelamento, host),
    qrCodeUrl: absoluteUrl(body.qrcode_url),
    consultUrl: absoluteUrl(body.url_consulta_nf),
    contingency: { offline, confirmed },
    rejectionFields: fieldsOf(body),
  };
}

function readCancelSnapshot(
  raw: unknown,
  ref: string,
  host: string,
  httpStatus: number,
): FocusNfceCancelSnapshot {
  const body = object(raw);
  const status =
    body?.status === 'cancelado'
      ? 'CANCELLED'
      : body?.status === 'erro_cancelamento'
        ? 'CANCEL_REJECTED'
        : null;
  if (!body || !status) {
    throw new FocusNfeError('UNKNOWN_OUTCOME', {
      httpStatus,
      origin: body ? 'UNKNOWN_STATUS' : 'MALFORMED',
    });
  }
  return {
    ref,
    status,
    sefazStatus: digits(body.status_sefaz, 4),
    sefazMessage: text(body.mensagem_sefaz, 500),
    cancellationXmlUrl: focusUrl(body.caminho_xml_cancelamento, host),
    protocol: digits(body.numero_protocolo, 20),
  };
}

/**
 * Le o retrato da empresa. Na simulacao (`dry_run=1`) nada e criado, e a
 * resposta pode vir sem `id`: o retrato sai com `id` nulo e `dryRun`
 * ligado, e vale como "o cadastro passou na validacao". A forma exata da
 * resposta da simulacao fica A CONFIRMAR no T2. Fora da simulacao, sem `id`
 * a resposta esta fora do contrato.
 */
function readCompanySnapshot(
  raw: unknown,
  httpStatus: number,
  dryRun = false,
): FocusCompanySnapshot {
  const body = object(raw);
  const id = body ? (digits(body.id, 18) ?? null) : null;
  if (!body || (id === null && !dryRun)) {
    throw new FocusNfeError('UNKNOWN_OUTCOME', {
      httpStatus,
      origin: 'MALFORMED',
    });
  }
  const token = (value: unknown) =>
    typeof value === 'string' && TOKEN.test(value) ? value : null;
  const cnpj = (value: unknown) => {
    const normalized = typeof value === 'string' ? normalizeCnpj(value) : '';
    return isValidCnpj(normalized) ? normalized : null;
  };
  const instant = (value: unknown) => {
    const raw = text(value, 40);
    return raw !== null && !Number.isNaN(Date.parse(raw))
      ? new Date(raw).toISOString()
      : null;
  };
  return {
    id,
    dryRun,
    cnpj: cnpj(body.cnpj),
    certificateValidFrom: instant(body.certificado_valido_de),
    certificateValidUntil: instant(body.certificado_valido_ate),
    certificateCnpj: cnpj(body.certificado_cnpj),
    tokens: new FocusCompanyTokens(
      token(body.token_producao),
      token(body.token_homologacao),
    ),
  };
}

function assertNumberVoidRequest(input: FocusNumberVoidRequest) {
  if (
    !/^[0-9A-Z]{12}[0-9]{2}$/.test(input.cnpj) ||
    !Number.isInteger(input.series) ||
    input.series < 1 ||
    input.series > 999 ||
    !Number.isInteger(input.firstNumber) ||
    !Number.isInteger(input.lastNumber) ||
    input.firstNumber < 1 ||
    input.lastNumber < input.firstNumber ||
    input.lastNumber > 999999999 ||
    input.reason.trim().length < 15 ||
    input.reason.length > 255
  )
    throw preflight('INVALID_REQUEST', ['inutilizacao']);
}

function readNumberVoid(value: unknown, host: string): FocusNumberVoidSnapshot {
  const row = object(value);
  const cnpj = text(row?.cnpj, 14);
  const model = integer(row?.modelo);
  const series = integer(row?.serie);
  const firstNumber = integer(row?.numero_inicial);
  const lastNumber = integer(row?.numero_final);
  const status =
    row?.status === 'autorizado'
      ? 'AUTHORIZED'
      : row?.status === 'erro_autorizacao'
        ? 'REJECTED'
        : null;
  if (
    !cnpj ||
    !/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj) ||
    model !== 65 ||
    series === null ||
    firstNumber === null ||
    lastNumber === null ||
    status === null
  )
    throw new FocusNfeError('UNKNOWN_OUTCOME', { origin: 'MALFORMED' });
  return {
    cnpj,
    model,
    series,
    firstNumber,
    lastNumber,
    status,
    sefazStatus: digits(row?.status_sefaz, 4),
    protocol: digits(row?.protocolo_sefaz, 20),
    xmlUrl: focusUrl(row?.caminho_xml, host),
  };
}

export class FocusNfeClient implements FiscalIssuerPort {
  constructor(private readonly http: IntegrationHttpTransport) {}

  async voidNfceNumbers(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    input: FocusNumberVoidRequest,
  ): Promise<FocusNumberVoidSnapshot> {
    assertNumberVoidRequest(input);
    const response = await this.send({
      method: 'POST',
      url: `${hostFor(environment)}/v2/nfce/inutilizacao`,
      headers: this.headers(credential, true),
      timeoutMs: ISSUE_TIMEOUT_MS,
      body: JSON.stringify({
        cnpj: input.cnpj,
        serie: String(input.series),
        numero_inicial: String(input.firstNumber),
        numero_final: String(input.lastNumber),
        justificativa: input.reason,
      }),
    });
    if (response.status < 200 || response.status > 202)
      throw classifyFocusRefusal(response);
    return readNumberVoid(response.body, hostFor(environment));
  }

  async listNfceNumberVoids(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    input: Omit<FocusNumberVoidRequest, 'reason'> & { year: number },
  ): Promise<FocusNumberVoidSnapshot[]> {
    assertNumberVoidRequest({ ...input, reason: 'Consulta da inutilizacao' });
    if (!Number.isInteger(input.year) || input.year < 2000 || input.year > 2099)
      throw preflight('INVALID_REQUEST', ['ano']);
    const query = new URLSearchParams({
      cnpj: input.cnpj,
      data_recebimento_inicial: `${input.year}-01-01`,
      data_recebimento_final: `${input.year}-12-31`,
      numero_inicial: String(input.firstNumber),
      numero_final: String(input.lastNumber),
    });
    const response = await this.send({
      method: 'GET',
      url: `${hostFor(environment)}/v2/nfce/inutilizacoes?${query.toString()}`,
      headers: this.headers(credential, false),
      timeoutMs: READ_TIMEOUT_MS,
      maxResponseBytes: 1024 * 1024,
    });
    if (response.status !== 200) throw classifyFocusRefusal(response);
    if (!Array.isArray(response.body) || response.body.length > 1000)
      throw new FocusNfeError('UNKNOWN_OUTCOME', { origin: 'MALFORMED' });
    return response.body.map((row: unknown) =>
      readNumberVoid(row, hostFor(environment)),
    );
  }

  /**
   * O transporte com a falha de rede ja traduzida: o que comprovadamente nao
   * saiu e `TRANSIENT`; o que saiu e nao voltou e `UNKNOWN_OUTCOME`. O erro
   * original nao atravessa (pode carregar a URL ou o corpo).
   */
  private async send(request: HttpRequest): Promise<HttpResponse> {
    try {
      return await this.http.request(request);
    } catch (error) {
      const neverDispatched = requestNeverDispatched(error);
      throw new FocusNfeError(
        neverDispatched ? 'TRANSIENT' : 'UNKNOWN_OUTCOME',
        { origin: 'TRANSPORT', neverDispatched },
      );
    }
  }

  private headers(credential: FocusNfeCredential, withBody: boolean) {
    return {
      Authorization: authorization(credential),
      Accept: 'application/json',
      ...(withBody ? { 'Content-Type': 'application/json' } : {}),
    };
  }

  private nfcePath(environment: FocusNfeEnvironment, ref: string) {
    if (typeof ref !== 'string' || !isFocusRef(ref)) {
      throw preflight('INVALID_REQUEST', ['ref']);
    }
    return `${hostFor(environment)}/v2/nfce`;
  }

  async issueNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
    body: FocusNfceBody,
  ): Promise<FocusNfceSnapshot> {
    const base = this.nfcePath(environment, ref);
    const headers = this.headers(credential, true);
    const response = await this.send({
      method: 'POST',
      url: `${base}?ref=${encodeURIComponent(ref)}`,
      headers,
      body: JSON.stringify(body),
      timeoutMs: ISSUE_TIMEOUT_MS,
    });
    if (response.status < 200 || response.status > 202) {
      const refusal = classifyFocusRefusal(response);
      if (refusal.kind === 'ALREADY_PROCESSED') {
        return this.existingNfce(credential, environment, ref, refusal);
      }
      throw refusal;
    }
    return readNfceSnapshot(
      response.body,
      ref,
      hostFor(environment),
      response.status,
    );
  }

  /**
   * O REENVIO do mesmo `ref` que a Focus responde com `already_processed`: a
   * nota existe na SEFAZ. O adaptador consulta e devolve o retrato dela, que
   * e o que o reenvio idempotente promete. Se a consulta falhar, sai a
   * propria recusa `ALREADY_PROCESSED`, que e repetivel e nao diz "nada
   * saiu": o erro da consulta nao atravessa, porque um `TRANSIENT` com
   * `neverDispatched` da consulta afirmaria que a emissao nao existiu.
   */
  private async existingNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
    refusal: FocusNfeError,
  ): Promise<FocusNfceSnapshot> {
    try {
      return await this.getNfce(credential, environment, ref);
    } catch {
      throw refusal;
    }
  }

  async getNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
  ): Promise<FocusNfceSnapshot> {
    const base = this.nfcePath(environment, ref);
    const response = await this.send({
      method: 'GET',
      url: `${base}/${encodeURIComponent(ref)}?completa=0`,
      headers: this.headers(credential, false),
      timeoutMs: READ_TIMEOUT_MS,
    });
    if (response.status !== 200) throw classifyFocusRefusal(response);
    return readNfceSnapshot(
      response.body,
      ref,
      hostFor(environment),
      response.status,
    );
  }

  async emailNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
    emails: string[],
  ): Promise<void> {
    const base = this.nfcePath(environment, ref);
    if (
      !Array.isArray(emails) ||
      emails.length < 1 ||
      emails.length > 10 ||
      emails.some(
        (email) =>
          typeof email !== 'string' ||
          email.length > 254 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email),
      )
    ) {
      throw preflight('INVALID_REQUEST', ['emails']);
    }
    const response = await this.send({
      method: 'POST',
      url: `${base}/${encodeURIComponent(ref)}/email`,
      headers: this.headers(credential, true),
      body: JSON.stringify({ emails: [...new Set(emails)] }),
      timeoutMs: READ_TIMEOUT_MS,
    });
    if (response.status !== 200) throw classifyFocusRefusal(response);
  }

  async cancelNfce(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    ref: string,
    justification: string,
  ): Promise<FocusNfceCancelSnapshot> {
    const base = this.nfcePath(environment, ref);
    const reason = nfceText(justification, JUSTIFICATION_MAX + 1);
    if (
      reason === null ||
      reason.length < JUSTIFICATION_MIN ||
      reason.length > JUSTIFICATION_MAX
    ) {
      throw preflight('INVALID_REQUEST', ['justificativa']);
    }
    const response = await this.send({
      method: 'DELETE',
      url: `${base}/${encodeURIComponent(ref)}`,
      headers: this.headers(credential, true),
      body: JSON.stringify({ justificativa: reason }),
      timeoutMs: ISSUE_TIMEOUT_MS,
    });
    if (response.status !== 200) {
      const refusal = classifyFocusRefusal(response);
      if (refusal.kind !== 'ALREADY_PROCESSED') throw refusal;
      // A nota ja foi cancelada (o reenvio do cancelamento): o retrato vem
      // da consulta. Consulta que nao diz "cancelada" nao vira cancelada.
      const existing = await this.existingNfce(
        credential,
        environment,
        ref,
        refusal,
      );
      if (existing.status !== 'CANCELLED') throw refusal;
      return {
        ref,
        status: 'CANCELLED',
        sefazStatus: existing.sefazStatus,
        sefazMessage: existing.sefazMessage,
        cancellationXmlUrl: existing.cancellationXmlUrl,
        protocol: existing.protocol,
      };
    }
    return readCancelSnapshot(
      response.body,
      ref,
      hostFor(environment),
      response.status,
    );
  }

  /**
   * O XML DA NOTA, para o armazenamento privado (F2). O endereco vem do
   * retrato (`caminho_xml_nota_fiscal` ja resolvido no host do ambiente), e
   * mesmo assim e conferido aqui: o Basic leva o token da empresa, e um
   * endereco de outro host (retrato adulterado, redirecionamento) o
   * entregaria a terceiros. Fora do host da Focus do ambiente, ou fora de
   * `https`, a chamada nem sai.
   *
   * Corpo acima do teto do XML fiscal (1 MiB) ou vazio e `UNKNOWN_OUTCOME`:
   * o job tenta de novo, e o armazenamento confere a forma do XML.
   */
  async downloadXml(
    credential: FocusNfeCredential,
    environment: FocusNfeEnvironment,
    url: string,
  ): Promise<Buffer> {
    const host = hostFor(environment);
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw preflight('INVALID_REQUEST', ['xmlUrl']);
    }
    if (
      parsed.origin !== host ||
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== ''
    ) {
      throw preflight('INVALID_REQUEST', ['xmlUrl']);
    }
    const response = await this.send({
      method: 'GET',
      url: parsed.toString(),
      headers: {
        Authorization: authorization(credential),
        Accept: 'application/xml',
      },
      timeoutMs: READ_TIMEOUT_MS,
      maxResponseBytes: XML_MAX_BYTES,
    });
    if (response.status !== 200) throw classifyFocusRefusal(response);
    const body = response.body;
    const bytes =
      typeof body === 'string'
        ? Buffer.from(body, 'utf8')
        : body instanceof Uint8Array
          ? Buffer.from(body)
          : null;
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > XML_MAX_BYTES) {
      throw new FocusNfeError('UNKNOWN_OUTCOME', {
        httpStatus: response.status,
        origin: 'MALFORMED',
      });
    }
    return bytes;
  }

  /** A API de empresas so existe em producao (referencia "Empresas"). */
  private companiesUrl(companyId?: string, dryRun = false) {
    if (companyId !== undefined && !COMPANY_ID.test(companyId)) {
      throw preflight('INVALID_REQUEST', ['id']);
    }
    const path = companyId
      ? `/v2/empresas/${encodeURIComponent(companyId)}`
      : '/v2/empresas';
    return `${FOCUS_NFE_PRODUCTION_HOST}${path}${dryRun ? '?dry_run=1' : ''}`;
  }

  /** Consulta cadastral publica: devolve apenas os campos do formulario. */
  async lookupCnpj(
    master: FocusNfeCredential,
    cnpj: string,
  ): Promise<FocusCompanyLookup> {
    if (!/^[0-9]{14}$/u.test(cnpj) || !isValidCnpj(cnpj)) {
      throw preflight('INVALID_REQUEST', ['cnpj']);
    }
    const response = await this.send({
      method: 'GET',
      url: `${FOCUS_NFE_PRODUCTION_HOST}/v2/cnpjs/${cnpj}`,
      headers: this.headers(master, false),
      timeoutMs: READ_TIMEOUT_MS,
    });
    if (response.status !== 200) throw classifyFocusRefusal(response);
    const body = object(response.body);
    if (!body || normalizeCnpj(text(body.cnpj, 20) ?? '') !== cnpj) {
      throw new FocusNfeError('UNKNOWN_OUTCOME', { origin: 'MALFORMED' });
    }
    const address = object(body.endereco);
    const ibge = text(address?.codigo_ibge ?? address?.codigo_municipio, 10);
    const postalCode = text(address?.cep, 12)?.replace(/[^0-9]/gu, '') ?? '';
    const state =
      typeof address?.uf === 'string' ? address.uf.trim().toUpperCase() : '';
    return {
      cnpj,
      legalName: text(body.razao_social, 150),
      tradeName: text(body.nome_fantasia, 150),
      addressPostalCode: /^[0-9]{8}$/u.test(postalCode) ? postalCode : null,
      addressStreet: text(address?.logradouro, 120),
      addressNumber: text(address?.numero, 60),
      addressComplement: text(address?.complemento, 120),
      addressDistrict: text(address?.bairro, 60),
      cityName: text(address?.nome_municipio, 120),
      cityIbgeCode: ibge && /^[0-9]{7}$/u.test(ibge) ? ibge : null,
      state:
        /^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/u.test(
          state,
        )
          ? state
          : null,
      // O endpoint de cadastro nao prova IE nem regime tributario.
      stateRegistration: null,
    };
  }

  async createCompany(
    master: FocusNfeCredential,
    body: FocusCompanyBody,
    options: { dryRun: boolean },
  ): Promise<FocusCompanySnapshot> {
    const response = await this.send({
      method: 'POST',
      url: this.companiesUrl(undefined, options.dryRun),
      headers: this.headers(master, true),
      body: JSON.stringify(body),
      timeoutMs: ISSUE_TIMEOUT_MS,
    });
    if (response.status !== 200 && response.status !== 201) {
      throw classifyFocusRefusal(response);
    }
    return readCompanySnapshot(response.body, response.status, options.dryRun);
  }

  async updateCompany(
    master: FocusNfeCredential,
    companyId: string,
    body: FocusCompanyBody,
    options: { dryRun: boolean },
  ): Promise<FocusCompanySnapshot> {
    const response = await this.send({
      method: 'PUT',
      url: this.companiesUrl(companyId, options.dryRun),
      headers: this.headers(master, true),
      body: JSON.stringify(body),
      timeoutMs: ISSUE_TIMEOUT_MS,
    });
    if (response.status !== 200) throw classifyFocusRefusal(response);
    return readCompanySnapshot(response.body, response.status, options.dryRun);
  }

  async getCompany(
    master: FocusNfeCredential,
    companyId: string,
  ): Promise<FocusCompanySnapshot> {
    const response = await this.send({
      method: 'GET',
      url: this.companiesUrl(companyId),
      headers: this.headers(master, false),
      timeoutMs: READ_TIMEOUT_MS,
    });
    if (response.status !== 200) throw classifyFocusRefusal(response);
    return readCompanySnapshot(response.body, response.status);
  }
}

// ---------------------------------------------------------------------------
// O corpo da empresa.
// ---------------------------------------------------------------------------

export type FocusCompanyProfile = Pick<
  FiscalProfileFields,
  | 'cnpj'
  | 'stateRegistration'
  | 'taxRegime'
  | 'legalName'
  | 'tradeName'
  | 'addressStreet'
  | 'addressNumber'
  | 'addressComplement'
  | 'addressDistrict'
  | 'addressPostalCode'
  | 'cityIbgeCode'
  | 'cityName'
  | 'state'
  | 'nfceSeries'
>;

/** O CSC de um ambiente: o id (numero, "000001") e o codigo. */
export type FocusCsc = { id: string; code: string };

export type FocusCompanySecrets = {
  /** O A1 em base64 (PFX/P12) e a senha: so em memoria, do assistente F6. */
  certificate?: { base64: string; password: string } | null;
  csc?: {
    production?: FocusCsc | null;
    homologation?: FocusCsc | null;
  } | null;
};

/**
 * O PROXIMO NUMERO da NFC-e em cada ambiente, para a filial que ja emite nota
 * hoje e mantem a serie que usa. Sem ele a Focus comeca do 1, e a SEFAZ
 * recusa por duplicidade (539) ate passar dos numeros ja usados. O perfil
 * fiscal (F1) ainda nao guarda esse dado: o assistente (F6) pede o proximo
 * numero ou forca uma serie nova. Vai como texto, como a referencia pede.
 */
export type FocusCompanyNumbering = {
  nextProductionNumber?: number | null;
  nextHomologationNumber?: number | null;
};

/** nNF: 1 a 999.999.999 (9 digitos no leiaute). */
const NFCE_NUMBER_MAX = 999_999_999;

const CSC_ID = /^[0-9]{1,6}$/u;
const CSC_CODE = /^[A-Za-z0-9]{16,36}$/u;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;

/**
 * O CORPO DA EMPRESA na Focus, a partir do perfil fiscal da filial (F1) e dos
 * segredos que o assistente (F6) traz em memoria.
 *
 * Inteiro onde a referencia pede inteiro (`regime_tributario`,
 * `id_token_nfce_*`). A inscricao estadual e o CEP tambem sao inteiros na
 * referencia, mas inteiro come o zero a esquerda: a IE de algumas UFs e todo
 * CEP de SP comecam por zero. Com zero a esquerda os dois vao como texto, com
 * todos os digitos (A CONFIRMAR no T2). O `id_token` do CSC ("000001") vai
 * como inteiro, como a referencia pede; tambem A CONFIRMAR no T2.
 *
 * `discrimina_impostos` liga o valor aproximado dos tributos no DANFE (Lei
 * 12.741/2012), que a Focus calcula pela tabela do IBPT; nao e imposto da
 * nota. A conferir com o contador (T4).
 */
export function buildFocusCompanyBody(
  profile: FocusCompanyProfile,
  secrets: FocusCompanySecrets = {},
  numbering: FocusCompanyNumbering = {},
): FocusCompanyBody {
  const missing: string[] = missingProfileFields(profile);
  const nextNumber = (
    which: 'nextProductionNumber' | 'nextHomologationNumber',
  ) => {
    const value = numbering[which] ?? null;
    if (value === null) return null;
    if (!Number.isSafeInteger(value) || value < 1 || value > NFCE_NUMBER_MAX) {
      missing.push(which);
      return null;
    }
    return String(value);
  };
  const nextProduction = nextNumber('nextProductionNumber');
  const nextHomologation = nextNumber('nextHomologationNumber');
  const cnpj = profile.cnpj ? normalizeCnpj(profile.cnpj) : '';
  if (cnpj && !isValidCnpj(cnpj)) missing.push('cnpj');
  const certificate = secrets.certificate ?? null;
  if (
    certificate &&
    (!BASE64.test(certificate.base64 ?? '') ||
      typeof certificate.password !== 'string' ||
      certificate.password.length === 0)
  ) {
    missing.push('certificate');
  }
  const csc = (which: 'production' | 'homologation') => {
    const value = secrets.csc?.[which] ?? null;
    if (!value) return null;
    if (!CSC_ID.test(value.id ?? '') || !CSC_CODE.test(value.code ?? '')) {
      missing.push(`csc.${which}`);
      return null;
    }
    return { id: Number(value.id), code: value.code };
  };
  const production = csc('production');
  const homologation = csc('homologation');
  if (missing.length > 0) {
    throw preflight('INVALID_REQUEST', [...new Set(missing)]);
  }
  const ie = String(profile.stateRegistration);
  const cep = String(profile.addressPostalCode);
  const series = String(profile.nfceSeries);
  return {
    nome: String(profile.legalName),
    ...(profile.tradeName ? { nome_fantasia: profile.tradeName } : {}),
    cnpj,
    inscricao_estadual: ie.startsWith('0') ? ie : Number(ie),
    regime_tributario: Number(profile.taxRegime),
    logradouro: String(profile.addressStreet),
    numero: String(profile.addressNumber),
    ...(profile.addressComplement
      ? { complemento: profile.addressComplement }
      : {}),
    bairro: String(profile.addressDistrict),
    municipio: String(profile.cityName),
    uf: String(profile.state),
    cep: cep.startsWith('0') ? cep : Number(cep),
    habilita_nfce: true,
    enviar_email_destinatario: false,
    discrimina_impostos: true,
    serie_nfce_producao: series,
    serie_nfce_homologacao: series,
    ...(nextProduction ? { proximo_numero_nfce_producao: nextProduction } : {}),
    ...(nextHomologation
      ? { proximo_numero_nfce_homologacao: nextHomologation }
      : {}),
    ...(production
      ? {
          csc_nfce_producao: production.code,
          id_token_nfce_producao: production.id,
        }
      : {}),
    ...(homologation
      ? {
          csc_nfce_homologacao: homologation.code,
          id_token_nfce_homologacao: homologation.id,
        }
      : {}),
    ...(certificate
      ? {
          arquivo_certificado_base64: certificate.base64,
          senha_certificado: certificate.password,
        }
      : {}),
  };
}
