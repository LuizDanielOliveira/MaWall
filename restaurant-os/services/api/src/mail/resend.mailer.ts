import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailProviderCredentialsService } from './mail-provider.factory';
import {
  MailAuthError,
  MailConfigurationError,
  MailMalformedResponseError,
  MailProviderUnavailableError,
  MailRateLimitedError,
  MailRejectedError,
  MailTimeoutError,
  MailTransportError,
} from './mail-transport.errors';
import type { MailerPort, MailSendReceipt, OutboundMail } from './mailer.port';

/**
 * MAIL-001 — primeiro provedor REAL de e-mail transacional (Resend).
 *
 * O adapter e SO transporte, como manda a porta: nao decide suppression, nao
 * decide kill switch, nao escreve journal. Ele faz exatamente quatro coisas —
 * pega a credencial no cofre, monta o corpo do Resend, poe o
 * `Idempotency-Key` do journal no cabecalho e traduz a resposta em erro
 * TIPADO ou recibo.
 *
 * DEFAULT-OFF em duas camadas independentes: `MAIL_PROVIDER` so cai aqui por
 * opt-in explicito (`resend`), e mesmo selecionado nada sai enquanto
 * `MAIL_ENABLED` for `false` (default) — o MailService nem chega a chamar a
 * porta.
 *
 * SEGREDO: a chave nunca vem de env crua. Ela e resolvida em memoria pelo
 * MailProviderCredentialsService a partir de `MAIL_PROVIDER_SECRET_REF`
 * (sealed:/scoped:), usada no cabecalho e descartada. Nenhum caminho deste
 * arquivo coloca a chave, o corpo do e-mail ou o endereco do destinatario
 * dentro de uma mensagem de erro: o unico pedaco do provedor que sobrevive
 * para o journal e o `name` curto do erro, filtrado por regex.
 */

/** Injecao do cliente HTTP. Ausente = `fetch` global do runtime. */
export const MAIL_HTTP_FETCH = Symbol('MAIL_HTTP_FETCH');

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/**
 * Sem dominio proprio verificado o Resend so aceita este remetente. Fica como
 * default configuravel (`MAIL_RESEND_FROM_FALLBACK`) para que ligar o envio
 * antes do DNS ficar pronto funcione, e trocar depois seja uma variavel.
 */
export const RESEND_SHARED_SENDER = 'onboarding@resend.dev';

/**
 * Teto do request do adapter. ESTRITAMENTE menor que o teto de transporte do
 * MailService (MAIL_SEND_TIMEOUT_MS), que por sua vez e menor que a janela de
 * reclaim do journal: assim quem desiste primeiro e sempre o adapter, e
 * nenhum request continua vivo quando a linha do journal vira reivindicavel.
 */
export const RESEND_DEFAULT_TIMEOUT_MS = 15_000;
export const RESEND_MAX_TIMEOUT_MS = 30_000;

export interface MailHttpRequest {
  method: 'POST';
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

export interface MailHttpResponse {
  status: number;
  headers?: Record<string, string>;
  text(): Promise<string>;
}

export type MailHttpFetch = (
  url: string,
  request: MailHttpRequest,
) => Promise<MailHttpResponse>;

/** Corpo aceito por POST /emails. Campos fora desta lista nao sao enviados. */
export interface ResendEmailPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
}

/**
 * Unico formato de `name` do provedor que aceitamos repassar adiante. Token
 * curto em caixa baixa (`validation_error`, `rate_limit_exceeded`): por
 * construcao nao cabe chave, e-mail nem corpo de mensagem.
 */
const PROVIDER_ERROR_NAME = /^[a-z0-9_]{1,60}$/;

export function buildResendPayload(
  message: OutboundMail,
  from: string,
): ResendEmailPayload {
  return {
    from,
    to: [message.to],
    subject: message.subject,
    html: message.html,
    text: message.text,
  };
}

/**
 * Le o `name` do erro do provedor, ou 'unknown'. Nunca devolve texto livre:
 * corpo nao-JSON, `name` ausente ou fora do formato viram 'unknown'.
 */
export function providerErrorName(rawBody: string): string {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    const name = (parsed as { name?: unknown } | null)?.name;
    if (typeof name === 'string' && PROVIDER_ERROR_NAME.test(name)) return name;
  } catch {
    return 'unknown';
  }
  return 'unknown';
}

/** Espera sugerida por `retry-after` (segundos), quando o provedor informa. */
export function parseRetryAfterMs(
  headers: Record<string, string> | undefined,
): number | null {
  const raw = headers?.['retry-after'] ?? headers?.['Retry-After'];
  if (!raw) return null;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.round(seconds * 1_000);
}

/**
 * Mapa de falha do Resend -> classe tipada. Exportado porque e ele, e nao o
 * caminho feliz, que o contrato desta capability protege.
 */
export function mapResendFailure(
  status: number,
  rawBody: string,
  headers?: Record<string, string>,
): MailTransportError {
  const name = providerErrorName(rawBody);
  if (status === 401) {
    return new MailAuthError(
      'MAIL_PROVIDER_UNAUTHORIZED',
      `Resend recusou a credencial (provider_error=${name}).`,
      status,
    );
  }
  if (status === 403) {
    return new MailAuthError(
      'MAIL_PROVIDER_FORBIDDEN',
      `Resend negou a operacao para esta credencial (provider_error=${name}).`,
      status,
    );
  }
  if (status === 429) {
    return new MailRateLimitedError(
      `Resend limitou a taxa de envio (provider_error=${name}).`,
      parseRetryAfterMs(headers),
    );
  }
  if (status >= 500) {
    return new MailProviderUnavailableError(
      'MAIL_PROVIDER_UNAVAILABLE',
      `Resend respondeu ${status} (provider_error=${name}).`,
      status,
    );
  }
  if (status >= 400) {
    // 422 e o caso nomeado pela capability (mensagem/remetente recusados),
    // mas todo 4xx que nao seja auth nem cota e do MESMO tipo: reenviar o
    // identico volta a ser recusado, entao e falha PERMANENTE.
    return new MailRejectedError(
      `Resend recusou a mensagem com ${status} (provider_error=${name}).`,
      status,
    );
  }
  return new MailProviderUnavailableError(
    'MAIL_PROVIDER_UNEXPECTED_STATUS',
    `Resend respondeu status inesperado ${status} (provider_error=${name}).`,
    status,
  );
}

/** Extrai o id da mensagem do 2xx; corpo fora do contrato e erro tipado. */
export function readResendMessageId(rawBody: string, status: number): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new MailMalformedResponseError(
      'Resend respondeu 2xx com corpo que nao e JSON.',
      status,
    );
  }
  const id = (parsed as { id?: unknown } | null)?.id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new MailMalformedResponseError(
      'Resend respondeu 2xx sem id de mensagem.',
      status,
    );
  }
  return id;
}

@Injectable()
export class ResendMailerAdapter implements MailerPort {
  readonly provider = 'resend';

  constructor(
    private readonly config: ConfigService,
    private readonly credentials: MailProviderCredentialsService,
    @Optional()
    @Inject(MAIL_HTTP_FETCH)
    private readonly httpFetch?: MailHttpFetch,
  ) {}

  async send(message: OutboundMail): Promise<MailSendReceipt> {
    const apiKey = await this.resolveApiKey();
    const payload = buildResendPayload(message, this.resolveSender(message));
    const response = await this.post(apiKey, payload, message);
    const rawBody = await readBody(response);
    if (response.status < 200 || response.status >= 300) {
      throw mapResendFailure(response.status, rawBody, response.headers);
    }
    return {
      provider: this.provider,
      providerMessageId: readResendMessageId(rawBody, response.status),
    };
  }

  /**
   * Remetente. Com `MAIL_FROM_ADDRESS` configurada, o MailService ja a
   * colocou em `message.from` e ela manda. Sem ela, cai no remetente
   * compartilhado do Resend — o unico que funciona antes do dominio proprio
   * ser verificado — em vez de mandar um endereco local que levaria 422.
   */
  private resolveSender(message: OutboundMail): string {
    const configured = this.config.get<string>('MAIL_FROM_ADDRESS');
    const address = configured
      ? message.from
      : (this.config.get<string>('MAIL_RESEND_FROM_FALLBACK') ??
        RESEND_SHARED_SENDER);
    return message.fromName ? `${message.fromName} <${address}>` : address;
  }

  private timeoutMs(): number {
    const raw = Number(
      this.config.get<string | number>(
        'MAIL_RESEND_TIMEOUT_MS',
        RESEND_DEFAULT_TIMEOUT_MS,
      ),
    );
    if (!Number.isFinite(raw) || raw <= 0) return RESEND_DEFAULT_TIMEOUT_MS;
    return Math.min(raw, RESEND_MAX_TIMEOUT_MS);
  }

  /**
   * Credencial em memoria. Erro do cofre NUNCA e repassado adiante com o
   * texto original: vira um codigo permanente, porque repetir com a mesma
   * configuracao daria exatamente o mesmo resultado.
   */
  private async resolveApiKey(): Promise<string> {
    let key: string;
    try {
      key = await this.credentials.resolveProviderSecret();
    } catch {
      throw new MailConfigurationError(
        'Credencial do Resend indisponivel: MAIL_PROVIDER_SECRET_REF ausente ou nao selada no cofre.',
      );
    }
    if (!key) {
      throw new MailConfigurationError(
        'Credencial do Resend resolvida vazia pelo cofre.',
      );
    }
    return key;
  }

  private async post(
    apiKey: string,
    payload: ResendEmailPayload,
    message: OutboundMail,
  ): Promise<MailHttpResponse> {
    if (message.signal.aborted) {
      throw new MailTimeoutError(
        'O orquestrador abortou o envio antes do request sair.',
      );
    }
    const timeoutMs = this.timeoutMs();
    const controller = new AbortController();
    const abortByOrchestrator = () => controller.abort();
    message.signal.addEventListener('abort', abortByOrchestrator, {
      once: true,
    });

    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new MailTimeoutError(
            `Resend nao respondeu dentro de ${timeoutMs}ms; request abortado.`,
          ),
        );
      }, timeoutMs);
    });

    const request: MailHttpRequest = {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        // Segunda linha de defesa da idempotencia: mesmo que um retry escape
        // do journal, o provedor devolve o MESMO envio em vez de outro.
        'Idempotency-Key': message.idempotencyKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    };

    try {
      // A chamada do transporte fica DENTRO do try porque ela pode falhar de
      // forma SINCRONA (fetch global ausente no runtime, cliente injetado que
      // lanca ao montar o request). Fora do try esse erro escaparia sem passar
      // por asMailTransportError — sem taxonomia, sem sanitizacao — e ainda
      // deixaria o timer do deadline vivo segurando o processo.
      const inFlight = this.transport()(RESEND_ENDPOINT, request);
      // O deadline pode vencer a corrida; sem este catch a promessa perdedora
      // viraria unhandledRejection quando finalmente falhar.
      inFlight.catch(() => undefined);
      return await Promise.race([inFlight, deadline]);
    } catch (error) {
      throw asMailTransportError(error);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      message.signal.removeEventListener('abort', abortByOrchestrator);
    }
  }

  /**
   * `fetch` do runtime adaptado a forma minima que este adapter consome. Os
   * cabecalhos sao normalizados para caixa baixa aqui porque e so assim que o
   * `retry-after` do 429 e legivel do mesmo jeito no fake e em producao.
   */
  private transport(): MailHttpFetch {
    if (this.httpFetch) return this.httpFetch;
    return async (url, request) => {
      const response = await fetch(url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        signal: request.signal,
      });
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      return {
        status: response.status,
        headers,
        text: () => response.text(),
      };
    };
  }
}

async function readBody(response: MailHttpResponse): Promise<string> {
  try {
    return await response.text();
  } catch {
    // Corpo ilegivel (conexao cortada no meio): tratado como corpo vazio, e o
    // status decide a classe. 2xx sem corpo cai em malformado (retryable).
    return '';
  }
}

/**
 * Normaliza qualquer coisa que o cliente HTTP jogue para a taxonomia tipada.
 * Nada da mensagem original de rede e repassado alem do `name` do erro — url
 * completa e detalhe de socket nao acrescentam nada ao journal e sao a porta
 * de entrada classica para dado que nao deveria estar la.
 */
function asMailTransportError(error: unknown): MailTransportError {
  if (error instanceof MailTransportError) return error;
  const name = error instanceof Error ? error.name : 'unknown';
  if (name === 'AbortError' || name === 'TimeoutError') {
    return new MailTimeoutError('Request ao Resend foi abortado.');
  }
  return new MailProviderUnavailableError(
    'MAIL_PROVIDER_NETWORK',
    `Falha de rede ao falar com o Resend (error_name=${sanitizeName(name)}).`,
    null,
  );
}

function sanitizeName(name: string): string {
  return /^[A-Za-z0-9_]{1,60}$/.test(name) ? name : 'unknown';
}
