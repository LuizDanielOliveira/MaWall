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
    const body = (response.body ?? {}) as Record<string, unknown>;
    const charges: Record<string, unknown>[] = Array.isArray(body.charges)
      ? body.charges.filter(isRecord)
      : [];
    const paidCharge = charges.find((charge) => charge.status === 'PAID');
    const firstChargeStatus = charges[0]?.status;
    const providerStatus = paidCharge
      ? 'PAID'
      : typeof body.status === 'string'
        ? body.status
        : typeof firstChargeStatus === 'string'
          ? firstChargeStatus
          : 'PENDING';
    return {
      providerChargeId,
      paid: Boolean(paidCharge),
      providerStatus,
    };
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
