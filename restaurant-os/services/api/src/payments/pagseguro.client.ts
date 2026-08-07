import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  INTEGRATION_HTTP_TRANSPORT,
  IntegrationAdapterError,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { FetchHttpTransport } from '../integrations/adapters/fetch-http.transport';

/**
 * M3 — client fino da Orders API do PagSeguro (PagBank) para Pix dinâmico.
 *
 * Sem PAGSEGURO_TOKEN configurado o recurso fica DESLIGADO com erro claro
 * (degradação graciosa — mesmo contrato dos demais provedores). Sandbox é o
 * default; produção só com PAGSEGURO_ENV=production explícito.
 */

const SANDBOX_URL = 'https://sandbox.api.pagseguro.com';
const PRODUCTION_URL = 'https://api.pagseguro.com';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `amount.summary.refunded` de uma charge do PagBank — o UNICO campo que
 * afirma quantos centavos ja voltaram. Ausente/ilegivel devolve null: quem
 * chama decide falhar fechado, nunca adivinhar zero.
 */
function refundedSummaryCents(charge: Record<string, unknown>): number | null {
  const amount = isRecord(charge.amount) ? charge.amount : undefined;
  const summary =
    amount && isRecord(amount.summary) ? amount.summary : undefined;
  const refunded = summary?.refunded;
  return typeof refunded === 'number' && Number.isInteger(refunded)
    ? refunded
    : null;
}

export interface PagSeguroPixCharge {
  providerChargeId: string;
  qrText: string | null;
  qrImageUrl: string | null;
  status: string;
  expiresAtIso: string | null;
}

export interface PagSeguroChargeStatus {
  providerChargeId: string;
  /** true quando o provedor confirma pagamento (charge PAID). */
  paid: boolean;
  providerStatus: string;
  /**
   * Id da CHARGE paga (CHAR_...) dentro do pedido (ORDE_...). E ele — nao o
   * id do pedido — que a API de estorno (`POST /charges/{id}/cancel`) exige.
   */
  paidChargeId: string | null;
  /**
   * Id da charge CANCELED, quando o pedido ja teve estorno total processado.
   * E a prova que a retentativa de um estorno com resposta perdida encontra.
   */
  canceledChargeId: string | null;
  /** Total ja estornado segundo `amount.summary.refunded` (null = ilegivel). */
  refundedCents: number | null;
}

export interface PagSeguroRefund {
  /** Id da charge cancelada no provedor — vira o comprovante do estorno. */
  providerRefundId: string;
  status: string;
  /** Valor CONFIRMADO pelo provedor — ja validado contra o pedido. */
  refundedCents: number;
}

@Injectable()
export class PagSeguroClient {
  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly configuredHttp?: IntegrationHttpTransport,
  ) {}

  enabled(): boolean {
    return Boolean(this.token());
  }

  environment(): 'sandbox' | 'production' {
    return this.config.get<string>('PAGSEGURO_ENV', 'sandbox') === 'production'
      ? 'production'
      : 'sandbox';
  }

  /** Cria um pedido com QR Code Pix dinâmico para o valor da cobrança. */
  async createPixCharge(input: {
    referenceId: string;
    amountCents: number;
    expiresAtIso: string;
    idempotencyKey: string;
  }): Promise<PagSeguroPixCharge> {
    const response = await this.http().request({
      method: 'POST',
      url: `${this.baseUrl()}/orders`,
      headers: {
        ...this.headers(),
        'x-idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({
        reference_id: input.referenceId,
        qr_codes: [
          {
            amount: { value: input.amountCents },
            expiration_date: input.expiresAtIso,
          },
        ],
      }),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CHARGE_FAILED',
        `Criacao de cobranca Pix recusada com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    const body = (response.body ?? {}) as Record<string, unknown>;
    const providerChargeId = typeof body.id === 'string' ? body.id : '';
    if (!providerChargeId) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CHARGE_INVALID',
        'Resposta de cobranca sem id.',
      );
    }
    const qr = Array.isArray(body.qr_codes)
      ? ((body.qr_codes[0] ?? {}) as Record<string, unknown>)
      : {};
    const links = Array.isArray(qr.links) ? qr.links : [];
    const png = links.find(
      (link) =>
        link &&
        typeof link === 'object' &&
        typeof (link as Record<string, unknown>).media === 'string' &&
        ((link as Record<string, unknown>).media as string).includes('image'),
    ) as Record<string, unknown> | undefined;

    return {
      providerChargeId,
      qrText: typeof qr.text === 'string' ? qr.text : null,
      qrImageUrl: png && typeof png.href === 'string' ? png.href : null,
      status: typeof body.status === 'string' ? body.status : 'PENDING',
      expiresAtIso:
        typeof qr.expiration_date === 'string' ? qr.expiration_date : null,
    };
  }

  /**
   * Consulta AUTORITATIVA da cobrança — o webhook nunca é confiado; quem
   * decide "pago" é esta resposta do provedor.
   */
  async consultCharge(
    providerChargeId: string,
  ): Promise<PagSeguroChargeStatus> {
    const response = await this.http().request({
      method: 'GET',
      url: `${this.baseUrl()}/orders/${encodeURIComponent(providerChargeId)}`,
      headers: this.headers(),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CONSULT_FAILED',
        `Consulta de cobranca recusada com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    // FALHA FECHADA em corpo ilegivel. Um 200 com HTML de gateway ou um
    // envelope de schema novo NAO e prova de "nao pago": tratar lixo como
    // nao-pago ja marcou cobranca vencida como EXPIRED com dinheiro dentro do
    // provedor. Sem `id` legivel (ou com `charges` que nao e lista de
    // objetos), a consulta e recusada como erro classificado e retryable.
    const body = response.body;
    if (!isRecord(body) || typeof body.id !== 'string' || !body.id) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CONSULT_INVALID',
        'Consulta 2xx com corpo ilegivel — impossivel afirmar nao-pago.',
        true,
      );
    }
    const rawCharges = body.charges ?? [];
    if (
      !Array.isArray(rawCharges) ||
      rawCharges.some((charge) => !isRecord(charge))
    ) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CONSULT_INVALID',
        'Consulta 2xx com bloco de charges fora do contrato.',
        true,
      );
    }
    const charges = rawCharges.filter(isRecord);
    const paidCharge = charges.find((charge) => charge.status === 'PAID');
    const canceledCharge = charges.find(
      (charge) => charge.status === 'CANCELED',
    );
    const firstChargeStatus = charges[0]?.status;
    const providerStatus = paidCharge
      ? 'PAID'
      : typeof body.status === 'string'
        ? body.status
        : typeof firstChargeStatus === 'string'
          ? firstChargeStatus
          : 'PENDING';
    const refundedCents = paidCharge
      ? refundedSummaryCents(paidCharge)
      : canceledCharge
        ? refundedSummaryCents(canceledCharge)
        : null;
    return {
      providerChargeId,
      paid: Boolean(paidCharge),
      providerStatus,
      paidChargeId:
        paidCharge && typeof paidCharge.id === 'string' && paidCharge.id
          ? paidCharge.id
          : null,
      canceledChargeId:
        canceledCharge &&
        typeof canceledCharge.id === 'string' &&
        canceledCharge.id
          ? canceledCharge.id
          : null,
      refundedCents,
    };
  }

  /**
   * Estorno (cancel) de uma charge Pix JA PAGA. A API do PagBank cancela a
   * CHARGE (CHAR_...), nao o pedido — o id vem de `consultCharge.paidChargeId`.
   * `x-idempotency-key` derivada da cobranca local: repetir o estorno depois
   * de uma resposta perdida nao devolve o dinheiro duas vezes no provedor.
   *
   * O comprovante e validado POR CENTAVO: `amount.summary.refunded` tem de
   * ser exatamente o valor pedido (piloto = um estorno por cobranca), senao a
   * resposta cacheada de uma tentativa anterior com OUTRO valor viraria
   * comprovante do valor errado no razao. Duas semanticas de cancel sao
   * aceitas ate a homologacao real (BLK-PIX-001 — item explicito do
   * checklist): charge CANCELED (total) ou charge mantida PAID com
   * summary.refunded incrementado (parcial).
   */
  async refundPixCharge(input: {
    providerPaidChargeId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<PagSeguroRefund> {
    const response = await this.http().request({
      method: 'POST',
      url: `${this.baseUrl()}/charges/${encodeURIComponent(
        input.providerPaidChargeId,
      )}/cancel`,
      headers: {
        ...this.headers(),
        'x-idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({ amount: { value: input.amountCents } }),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_FAILED',
        `Estorno da cobranca recusado com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    const body = response.body;
    if (!isRecord(body) || typeof body.id !== 'string' || !body.id) {
      // 2xx com corpo ilegivel: o estorno PODE ter acontecido no provedor.
      // Falhar fechado obriga o operador a repetir com a MESMA chave (que o
      // provedor dedupe) em vez de o codigo adivinhar um desfecho.
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_INVALID',
        'Resposta 2xx de estorno sem charge legivel — desfecho desconhecido.',
        true,
      );
    }
    const status = typeof body.status === 'string' ? body.status : '';
    if (status !== 'CANCELED' && status !== 'PAID') {
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_REFUSED',
        `Provedor respondeu 2xx mas a charge ficou ${status || 'sem status'} em vez de CANCELED/PAID.`,
      );
    }
    const refundedCents = refundedSummaryCents(body);
    if (refundedCents === null) {
      // Comprovante sem valor legivel: o dinheiro PODE ter saido, mas nao ha
      // como validar o centavo. Falha fechada e retryable — a MESMA chave
      // devolve o mesmo comprovante, nunca um segundo estorno.
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_INVALID',
        'Comprovante 2xx sem amount.summary.refunded legivel — impossivel validar o valor estornado.',
        true,
      );
    }
    if (status === 'PAID' && refundedCents <= 0) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_REFUSED',
        'Provedor manteve a charge PAID sem nada estornado — estorno nao aplicado.',
      );
    }
    if (refundedCents !== input.amountCents) {
      // Divergencia = resposta cacheada de outra tentativa (dedupe da chave)
      // ou semantica inesperada do provedor. O razao NUNCA copia o pedido, so
      // o comprovante — e um comprovante divergente vai para conciliacao
      // manual, nao para os livros. Nao-retryable: repetir com a mesma chave
      // devolve o mesmo comprovante divergente.
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_MISMATCH',
        `Provedor confirma ${refundedCents} centavos estornados, mas o pedido foi de ${input.amountCents} — conciliar manualmente.`,
      );
    }
    return { providerRefundId: body.id, status, refundedCents };
  }

  private baseUrl(): string {
    return this.environment() === 'production' ? PRODUCTION_URL : SANDBOX_URL;
  }

  private token(): string {
    return this.config.get<string>('PAGSEGURO_TOKEN', '') ?? '';
  }

  private headers(): Record<string, string> {
    const token = this.token();
    if (!token) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_DISABLED',
        'PAGSEGURO_TOKEN nao configurado — Pix integrado desligado.',
      );
    }
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  private http(): IntegrationHttpTransport {
    return this.configuredHttp ?? new FetchHttpTransport();
  }
}
