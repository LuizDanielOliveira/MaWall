/**
 * O PAGBANK DA FILIAL — o mesmo cliente da Orders API, com a credencial da
 * CONTA DO RESTAURANTE em vez da variavel de ambiente.
 *
 * `PagSeguroClient` le `PAGSEGURO_TOKEN` do processo, e por isso todo dinheiro
 * que passa por ele cai numa conta so (o furo descrito em
 * `pix-online-provider.port.ts`). Esta classe reaproveita o que ele ja sabe
 * fazer — criar pedido Pix, cobrar cartao cifrado, consultar, estornar com
 * comprovante por centavo, a parede de PCI — e troca APENAS as quatro leituras
 * de configuracao: token, ambiente, URL de aviso e identidade do pagador. Todas
 * passam a vir do vinculo Connect da filial, gravado em
 * `PaymentProviderAccount` com `provider = 'pagbank'`.
 *
 * `pagbank` e nao `pagseguro` na coluna de proposito: as cobrancas antigas com
 * `pagseguro` foram emitidas na conta GLOBAL e continuam sendo consultadas por
 * ela. Uma cobranca com `pagbank` so e consultada, estornada ou liquidada com o
 * token da conta que a recebeu.
 */

import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAdapterError,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import type {
  CardOnlineCharge,
  CardOnlineChargeInput,
  CardOnlineChargeStatus,
  CardOnlineProvider,
} from './card-online-provider.port';
import type {
  PixOnlineCharge,
  PixOnlineChargeInput,
  PixOnlineChargeStatus,
  PixOnlineEnvironment,
  PixOnlineProvider,
  PixOnlineRefund,
  PixOnlineRefundInput,
} from './pix-online-provider.port';
import { PagSeguroClient } from './pagseguro.client';

export const PAGBANK_PROVIDER = 'pagbank';

/** E-mail que o servico manda quando o cliente nao informou nenhum. */
const EMAIL_DE_PREENCHIMENTO = 'pagador@mawall.com.br';

/** O teto do `soft_descriptor` no PagBank. */
const SOFT_DESCRIPTOR_MAX = 17;

/** O teto de `items[].name` no PagBank. */
const ITEM_NAME_MAX = 64;

/**
 * OS ITENS DO PEDIDO DE CARTAO — obrigatorios no PagBank (400 no sandbox sem
 * eles). A cesta tem de fechar o valor cobrado: `items` traz produto e
 * complemento, e o total soma entrega e subtrai cupom. Quando a conta nao
 * fecha, vai uma linha so com o total, em vez de uma cesta que contradiz a
 * cobranca (mesma regra do cartao do Mercado Pago).
 */
function itensDoPedido(
  input: CardOnlineChargeInput,
): { name: string; quantity: number; unitAmountCents: number }[] {
  const itens = (input.items ?? []).filter(
    (item) =>
      item.title.trim() &&
      Number.isInteger(item.quantity) &&
      item.quantity > 0 &&
      Number.isInteger(item.unitPriceCents) &&
      item.unitPriceCents > 0,
  );
  const soma = itens.reduce(
    (total, item) => total + item.quantity * item.unitPriceCents,
    0,
  );
  if (itens.length === 0 || soma !== input.amountCents) {
    return [
      { name: 'Pedido', quantity: 1, unitAmountCents: input.amountCents },
    ];
  }
  return itens.map((item) => ({
    name: item.title.trim().slice(0, ITEM_NAME_MAX),
    quantity: item.quantity,
    unitAmountCents: item.unitPriceCents,
  }));
}

export interface PagBankAccountCredential {
  accessToken: string;
  /** `ACCO_...` — a conta que recebe, como o PagBank a nomeia. */
  accountRef: string;
  environment: PixOnlineEnvironment;
  /** URL de aviso declarada em todo pedido. Vazia = sem aviso (so varredura). */
  notificationUrl: string;
  /** Identidade do titular, exigida pelo PagBank em todo pedido. */
  accountEmail: string | null;
  accountTaxId: string | null;
  /** Chave publica de cifragem do cartao, da MESMA conta. */
  publicKey: string | null;
}

export class PagBankAccountClient extends PagSeguroClient {
  constructor(
    readonly credential: PagBankAccountCredential,
    http: IntegrationHttpTransport,
  ) {
    // Nenhuma leitura de `config` sobra: as quatro foram sobrescritas abaixo.
    super(undefined as unknown as ConfigService, http);
  }

  override enabled(): boolean {
    return Boolean(this.credential.accessToken);
  }

  override environment(): 'sandbox' | 'production' {
    return this.credential.environment;
  }

  protected override token(): string {
    return this.credential.accessToken;
  }

  protected override webhookUrl(): string {
    const url = this.credential.notificationUrl;
    return url.startsWith('https://') ? url : '';
  }

  protected override payerIdentity(): { email: string; taxId: string } {
    const email = (this.credential.accountEmail ?? '').trim();
    const taxId = (this.credential.accountTaxId ?? '').replace(/\D/g, '');
    if (!email || !taxId) {
      throw new IntegrationAdapterError(
        'PAGBANK_ACCOUNT_IDENTITY_MISSING',
        'Informe o e-mail e o CPF/CNPJ da conta PagBank em Configuracoes > Pagamentos: o PagBank recusa cobranca sem eles.',
        false,
        true,
      );
    }
    // O PagBank exige `customer.email` e recusa o e-mail do proprio vendedor
    // (40001 e 40002, medidos no sandbox em 02/11/2026). O documento do titular
    // e aceito, e a loja nao pede CPF nem e-mail no Pix.
    return { email: EMAIL_DE_PREENCHIMENTO, taxId };
  }

  /** O e-mail do comprador, ou o de preenchimento se for o do vendedor. */
  buyerEmail(email?: string | null): string {
    const informado = (email ?? '').trim();
    const vendedor = (this.credential.accountEmail ?? '').trim().toLowerCase();
    return informado && informado.toLowerCase() !== vendedor
      ? informado
      : EMAIL_DE_PREENCHIMENTO;
  }

  /**
   * O Pix pelo formato atual do PagBank: uma cobranca com `type: PIX`. O texto
   * e o QR voltam em `charges[]` (201 medido no sandbox em 02/11/2026). O bloco
   * `qr_codes` esta marcado como "[Depreciado]" na documentacao.
   */
  protected override pixOrderPayment(input: {
    referenceId: string;
    amountCents: number;
    expiresAtIso: string;
  }): Record<string, unknown> {
    return {
      charges: [
        {
          reference_id: input.referenceId,
          amount: { value: input.amountCents, currency: 'BRL' },
          payment_method: {
            type: 'PIX',
            pix: { expiration_date: input.expiresAtIso },
          },
        },
      ],
    };
  }

  /** A identidade, para quem monta a cobranca de cartao. */
  identity(): { email: string; taxId: string } {
    return this.payerIdentity();
  }
}

/** O Pix da filial no PagBank, na forma da porta. */
export class PagBankPixProvider implements PixOnlineProvider {
  readonly provider = PAGBANK_PROVIDER;
  readonly environment: PixOnlineEnvironment;
  readonly accountRef: string;

  constructor(readonly client: PagBankAccountClient) {
    this.environment = client.credential.environment;
    this.accountRef = client.credential.accountRef;
  }

  async createPixCharge(input: PixOnlineChargeInput): Promise<PixOnlineCharge> {
    const charge = await this.client.createPixCharge(input);
    return {
      providerChargeId: charge.providerChargeId,
      qrText: charge.qrText,
      qrImageUrl: charge.qrImageUrl,
      status: charge.status,
      expiresAtIso: charge.expiresAtIso,
      accountRef: this.accountRef,
    };
  }

  async consultCharge(
    providerChargeId: string,
  ): Promise<PixOnlineChargeStatus> {
    const status = await this.client.consultCharge(providerChargeId);
    return {
      providerChargeId: status.providerChargeId,
      paid: status.paid,
      providerStatus: status.providerStatus,
      // O PagBank nao expoe disputa na consulta do pedido.
      dispute: null,
      refundableChargeId: status.paidChargeId,
      refundedChargeId: status.canceledChargeId,
      refundedCents: status.refundedCents,
      authorizedChargeId: status.authorizedChargeId,
      paidCents: status.paidCents,
      feeCents: status.feeCents,
      settlementDateIso: status.settlementDateIso,
    };
  }

  async refundPixCharge(input: PixOnlineRefundInput): Promise<PixOnlineRefund> {
    const refund = await this.client.refundPixCharge({
      providerPaidChargeId: input.refundableChargeId,
      amountCents: input.amountCents,
      idempotencyKey: input.idempotencyKey,
    });
    return {
      providerRefundId: refund.providerRefundId,
      status: refund.status,
      refundedCents: refund.refundedCents,
    };
  }
}

/**
 * O cartao da filial no PagBank, na forma da porta.
 *
 * O `cardToken` da porta, neste trilho, e o blob que o SDK do PagBank cifrou no
 * navegador com a chave publica DESTA conta (`PagSeguro.encryptCard`). Ele
 * atravessa opaco, como o token do Mercado Pago; a parede de PCI do
 * `PagSeguroClient` continua varrendo todo campo antes de sair do processo.
 */
export class PagBankCardProvider implements CardOnlineProvider {
  readonly provider = PAGBANK_PROVIDER;
  readonly environment: PixOnlineEnvironment;
  readonly accountRef: string;
  readonly publicKey: string | null;

  constructor(readonly client: PagBankAccountClient) {
    this.environment = client.credential.environment;
    this.accountRef = client.credential.accountRef;
    this.publicKey = client.credential.publicKey;
  }

  async createCardCharge(
    input: CardOnlineChargeInput,
  ): Promise<CardOnlineCharge> {
    const identidade = this.client.identity();
    const comprador = (input.buyerName ?? '').trim() || 'Cliente';
    const descritor = (input.statementDescriptor ?? '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9 ]/g, '')
      .trim()
      .slice(0, SOFT_DESCRIPTOR_MAX);

    const result = await this.client.createCardCharge({
      referenceId: input.referenceId,
      amountCents: input.amountCents,
      kind: 'CREDIT',
      encryptedCard: input.cardToken,
      installments: input.installments,
      holderName: ((input.holderName ?? '').trim() || comprador).slice(0, 30),
      ...(input.payerDocument ? { holderTaxId: input.payerDocument } : {}),
      capture: true,
      ...(descritor ? { softDescriptor: descritor } : {}),
      ...(input.description
        ? { description: input.description.slice(0, 64) }
        : {}),
      customer: {
        name: comprador.slice(0, 60),
        email: this.client.buyerEmail(input.payerEmail),
        taxId: input.payerDocument || identidade.taxId,
      },
      items: itensDoPedido(input),
      idempotencyKey: input.idempotencyKey,
    });

    const outcome = result.paid
      ? 'AUTHORIZED'
      : result.declined
        ? 'DECLINED'
        : 'IN_PROCESS';
    return {
      // O pedido (ORDE_) e o que se consulta; a charge (CHAR_) e o que se
      // cancela, e ela e redescoberta pela consulta na hora do estorno.
      providerChargeId: result.providerOrderId,
      outcome,
      providerStatus: result.status,
      providerStatusDetail: null,
      declineReason: outcome === 'DECLINED' ? result.declineReason : null,
      customerMessage: outcome === 'DECLINED' ? result.customerMessage : null,
      challenge: null,
      challengeRequested: false,
      card: {
        brand: result.card.brand,
        last4: result.card.last4,
        authorizationCode: result.card.authorizationCode,
        threeDSStatus: result.card.threeDSStatus,
      },
      paidCents: result.capturedCents,
      feeCents: result.feeCents,
      settlementDateIso: result.settlementDateIso,
      accountRef: this.accountRef,
    };
  }

  async consultCharge(
    providerChargeId: string,
  ): Promise<CardOnlineChargeStatus> {
    const status = await this.client.consultCharge(providerChargeId);
    return {
      paid: status.paid,
      paidCents: status.paidCents,
      feeCents: status.feeCents,
      settlementDateIso: status.settlementDateIso,
      providerStatus: status.providerStatus,
      providerStatusDetail: null,
      dispute: null,
      refundedCents: status.refundedCents,
    };
  }

  /**
   * O PagBank nao busca pedido pela nossa referencia. Lancar (e nao devolver
   * `null`) e o que impede alguem de ler "nada encontrado" como "nunca
   * cobrado": a linha sem id segue para a expiracao local, que e a rede que o
   * trilho antigo sempre teve.
   */
  findChargeByReference(): Promise<never> {
    return Promise.reject(
      new IntegrationAdapterError(
        'PAGBANK_REFERENCE_SEARCH_UNSUPPORTED',
        'O PagBank nao oferece busca de pedido pela referencia externa.',
        true,
      ),
    );
  }
}
