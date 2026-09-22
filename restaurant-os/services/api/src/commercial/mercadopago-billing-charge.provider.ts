import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  INTEGRATION_HTTP_TRANSPORT,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  BillingChargeInvalidRequestError,
  BillingChargeNotFoundError,
  BillingChargeProtocolError,
  BillingChargeProviderDisabledError,
  BillingChargeTimeoutError,
  BillingChargeUnavailableError,
  type BillingChargeLookup,
  type BillingChargeOutcome,
  type BillingChargeProviderPort,
  type BillingChargeQuery,
  type BillingChargeRequest,
  type BillingRefundOutcome,
  type BillingRefundRequest,
} from './billing-charge.port';

/**
 * A MENSALIDADE DO MAWALL, COBRADA DE VERDADE.
 *
 * Este e o unico lugar deste sistema em que um token GLOBAL do Mercado Pago e
 * legitimo, e a excecao precisa estar escrita porque o resto do repositorio diz
 * o contrario com todas as letras.
 *
 * `pix-online-provider.port.ts` existe para tornar impossivel cobrar o cliente
 * de um restaurante com uma credencial que nao seja daquela filial — uma unica
 * variavel de ambiente ali significaria treze filiais de treze donos creditando
 * a mesma conta bancaria. Aqui a direcao e a INVERSA: quem recebe e o MaWall,
 * de todos os assinantes, e uma credencial por tenant seria o absurdo
 * equivalente (cada restaurante pagando a mensalidade para a propria conta).
 *
 * A regra que separa os dois casos, em uma frase: a credencial pertence a quem
 * RECEBE. No Pix do salao quem recebe e o restaurante; na mensalidade quem
 * recebe e o MaWall.
 *
 * O QUE ESTE ADAPTER NUNCA DEIXA ESCAPAR. A porta promete `BillingChargeError`
 * e o chamador (`chargeErrorDisposition`) decide o destino do dinheiro lendo
 * `retryable` e `failureClass` — nunca a mensagem. Um `IntegrationAdapterError`
 * cru subindo daqui chegaria como erro desconhecido e viraria degrau de dunning
 * sobre uma cobranca que talvez tenha sido capturada. Por isso TODA saida
 * possivel deste arquivo e traduzida, e a traducao e conservadora: quando a
 * resposta e ilegivel, a classe e `MALFORMED` (ambiguo, reconcilia antes de
 * queimar a tentativa) e nunca `NOT_FOUND` (que afirmaria ausencia de efeito).
 */

const BASE_URL = 'https://api.mercadopago.com';

/** Prazo do Pix da mensalidade. Um dia util e o piso razoavel para um boleto. */
const PIX_EXPIRACAO_HORAS = 24;

/**
 * O Mercado Pago fala REAIS com decimais; o sistema inteiro fala CENTAVOS
 * inteiros. A conversao mora aqui e nao no chamador pela mesma razao que
 * `mercadopago.client.ts` faz igual: um `/100` perdido no meio de um payload e
 * como uma cobranca sai cem vezes menor sem ninguem perceber.
 */
export function centavosParaReais(cents: number): number {
  return Math.round(cents) / 100;
}

export function reaisParaCentavos(amount: unknown): number | null {
  const numero = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(numero)) return null;
  return Math.round(numero * 100);
}

/** Esperando o pagador. Nem sucesso, nem falha — o terceiro desfecho. */
const STATUS_ESPERANDO = new Set(['pending', 'in_process', 'in_mediation']);

type Corpo = Record<string, unknown>;

function corpoDe(body: unknown): Corpo | null {
  return body !== null && typeof body === 'object' && !Array.isArray(body)
    ? (body as Corpo)
    : null;
}

function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim().length > 0
    ? valor.trim()
    : null;
}

/**
 * ID DE RECURSO DO PROVEDOR — venha ele como string ou como numero.
 *
 * O QUE ACONTECEU. O Mercado Pago serializa id de recurso como NUMERO em JSON
 * (`{"id": 1329482041}`), e `texto()` so aceita string. O caminho de COBRANCA
 * ja sabia disso e contornava na mao (`texto(corpo.id) ?? texto(String(...))`);
 * o caminho de ESTORNO nao contornava, entao `texto(corpo?.id)` devolvia null
 * para toda resposta REAL e todo estorno APROVADO virava
 * `BillingChargeProtocolError`: o dinheiro voltava para o assinante e deste
 * lado ficava registrado que o estorno falhou.
 *
 * POR QUE UM HELPER, e nao a mesma coercao escrita duas vezes. Ela ja tinha
 * divergido uma vez — e essa divergencia e o defeito acima. Repetida, a
 * proxima leitura de id deste arquivo nasce com a mesma chance de ficar para
 * tras; concentrada, ela so pode estar certa ou errada em toda parte, e um
 * unico teste responde por todas.
 *
 * SO IDENTIFICADOR ENTRA AQUI. `status`, `status_detail`, `barcode` e
 * `date_of_expiration` continuam passando por `texto()` e continuam exigindo
 * string: um numero naqueles campos e corpo malformado, e coagi-lo esconderia
 * exatamente o que este arquivo falha fechado para nao aceitar.
 */
function identificador(valor: unknown): string | null {
  // `Number.isFinite` recusa NaN e Infinity, que viram "NaN"/"Infinity" em
  // `String()` e passariam por id legivel.
  if (typeof valor === 'number') {
    return Number.isFinite(valor) ? String(valor) : null;
  }
  return texto(valor);
}

@Injectable()
export class MercadoPagoBillingChargeProvider implements BillingChargeProviderPort {
  readonly provider = 'mercadopago';

  constructor(
    private readonly config: ConfigService,
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly http: IntegrationHttpTransport,
    private readonly prisma: PrismaService,
    private readonly secrets: SecretResolverService,
  ) {}

  /**
   * `enabled` responde "este ambiente tem como cobrar?", e nao "o provedor
   * esta escolhido?". Sem token, todo `charge()` viraria uma recusa por
   * tentativa por fatura — o relogio da regua ja consulta este campo antes de
   * abrir ciclo, e um `true` mentiroso transformaria uma configuracao faltando
   * numa avalanche de faturas falhadas.
   */
  get enabled(): boolean {
    return Boolean(this.tokenConfigurado());
  }

  async charge(request: BillingChargeRequest): Promise<BillingChargeOutcome> {
    this.assertPedido(request);
    const token = this.exigirToken();
    const cliente = await this.clienteDoTenant(request.tenantId);

    /*
     * O MEIO SAI DA CONTA, e nao do chamador.
     *
     * `BillingChargeRequest` nao carrega meio de pagamento de proposito: quem
     * decide COMO uma conta paga e o dono dela, uma vez, na tela de assinatura
     * — nao o relogio, a cada ciclo. Passar o meio pela requisicao faria a
     * regua de inadimplencia precisar saber de cartao e de Pix, e ela existe
     * justamente para nao precisar.
     */
    if (cliente.defaultMethod === 'CARD') {
      return this.cobrarCartaoEmArquivo(request, token, cliente);
    }
    return this.cobrarAvulso(request, token, cliente);
  }

  async getCharge(query: BillingChargeQuery): Promise<BillingChargeLookup> {
    const token = this.exigirToken();
    /*
     * A CONSULTA E POR `external_reference`, e nao pelo id do pagamento.
     *
     * A porta promete "consulte o desfecho DESTA TENTATIVA" e entrega apenas a
     * chave idempotente — que e exatamente o caso em que a resposta se perdeu e
     * nao ha id nenhum guardado. `external_reference` carrega essa chave desde
     * a criacao, e a busca por ele e o unico caminho que funciona no cenario
     * para o qual esta consulta existe.
     */
    const resposta = await this.pedir({
      method: 'GET',
      url: `${BASE_URL}/v1/payments/search?external_reference=${encodeURIComponent(
        query.idempotencyKey,
      )}`,
      headers: this.headers(token),
    });

    if (resposta.status === 404) return { status: 'UNKNOWN' };
    this.assertResposta(resposta.status);

    const corpo = corpoDe(resposta.body);
    const resultados = Array.isArray(corpo?.results) ? corpo.results : null;
    if (!resultados) throw new BillingChargeProtocolError();
    if (resultados.length === 0) return { status: 'UNKNOWN' };

    /*
     * O MAIS RECENTE, e nao o primeiro.
     *
     * A busca pode devolver mais de um quando uma retentativa nasceu antes de
     * a primeira ser cancelada. Ler o primeiro da lista faria a consulta
     * responder sobre uma cobranca abandonada, e o desfecho vivo passaria
     * despercebido — o cliente pagaria e a fatura continuaria em aberto.
     */
    const maisRecente = [...resultados]
      .map((item) => corpoDe(item))
      .filter((item): item is Corpo => item !== null)
      .sort((a, b) =>
        String(b.date_created ?? '').localeCompare(
          String(a.date_created ?? ''),
        ),
      )[0];
    if (!maisRecente) throw new BillingChargeProtocolError();

    return this.desfechoDe(maisRecente);
  }

  async refund(request: BillingRefundRequest): Promise<BillingRefundOutcome> {
    if (
      !Number.isSafeInteger(request.amountCents) ||
      request.amountCents <= 0
    ) {
      throw new BillingChargeInvalidRequestError(
        'Valor de estorno de mensalidade invalido.',
      );
    }
    const token = this.exigirToken();
    const resposta = await this.pedir({
      method: 'POST',
      url: `${BASE_URL}/v1/payments/${encodeURIComponent(
        request.externalPaymentId,
      )}/refunds`,
      headers: this.headers(token, request.idempotencyKey),
      body: JSON.stringify({ amount: centavosParaReais(request.amountCents) }),
    });

    if (resposta.status === 404) throw new BillingChargeNotFoundError();
    if (resposta.status >= 400 && resposta.status < 500) {
      /*
       * 4xx NO ESTORNO E RECUSA, e nao falha de transporte.
       *
       * Devolver `REJECTED` em vez de lancar e o contrato da porta: estorno
       * recusado e um desfecho que o chamador precisa registrar, nao um erro
       * para retentar. Lancar aqui faria o worker de estorno tentar de novo
       * para sempre contra uma recusa definitiva.
       */
      return {
        status: 'REJECTED',
        failureCode: `MERCADOPAGO_REFUND_${resposta.status}`,
      };
    }
    this.assertResposta(resposta.status);

    const corpo = corpoDe(resposta.body);
    /*
     * `refund_id` fica como segunda leitura por PRUDENCIA, e nao por evidencia:
     * o `POST /v1/payments/{id}/refunds` responde com `id`, e `refund_id` nao
     * aparece em nenhum corpo observado neste repositorio. Tirar o fallback sem
     * ter olhado uma resposta real trocaria uma linha morta por um estorno
     * perdido; ele nao custa nada e nao afrouxa nada.
     */
    const id = identificador(corpo?.id) ?? identificador(corpo?.refund_id);
    const devolvido = reaisParaCentavos(corpo?.amount);
    if (!id || devolvido === null) throw new BillingChargeProtocolError();

    /*
     * O VALOR CONFERIDO POR CENTAVO antes de virar desfecho.
     *
     * Um estorno parcial devolvido como total faria o razao registrar dinheiro
     * que nao voltou. O provedor e a autoridade sobre quanto saiu; a
     * comparacao existe para que uma divergencia vire erro em vez de linha.
     */
    if (devolvido !== request.amountCents) {
      throw new BillingChargeProtocolError();
    }

    return {
      status: 'REFUNDED',
      externalRefundId: id,
      amountCents: devolvido,
    };
  }

  // ─────────────────────────────── cobranca ────────────────────────────────

  /**
   * Cartao em arquivo. O numero do cartao NUNCA passa por aqui: o que a linha
   * guarda e o `card_id`, uma referencia opaca que o Mercado Pago devolve
   * depois de o NAVEGADOR tokenizar. E o que mantem o PAN fora deste servidor.
   */
  private async cobrarCartaoEmArquivo(
    request: BillingChargeRequest,
    token: string,
    cliente: ClienteDeCobranca,
  ): Promise<BillingChargeOutcome> {
    if (!cliente.cardId || !cliente.externalCustomerRef) {
      /*
       * Conta marcada como CARD e sem cartao cadastrado nao e falha de
       * transporte: e configuracao. `INVALID_REQUEST` nao e retentavel, entao
       * a regua trata como degrau de dunning em vez de bater no provedor a
       * cada hora contra algo que so o dono resolve.
       */
      throw new BillingChargeInvalidRequestError(
        'Assinatura configurada para cartao e sem cartao cadastrado.',
      );
    }

    const resposta = await this.pedir({
      method: 'POST',
      url: `${BASE_URL}/v1/payments`,
      headers: this.headers(token, request.idempotencyKey),
      body: JSON.stringify({
        transaction_amount: centavosParaReais(request.amountCents),
        description: 'MaWall - assinatura',
        token: cliente.cardId,
        installments: 1,
        payer: { type: 'customer', id: cliente.externalCustomerRef },
        external_reference: request.idempotencyKey,
        notification_url: this.notificationUrl(),
      }),
    });

    this.assertResposta(resposta.status);
    const corpo = corpoDe(resposta.body);
    if (!corpo) throw new BillingChargeProtocolError();
    return this.desfechoDe(corpo);
  }

  /** Pix ou boleto avulso — a cobranca nasce ESPERANDO, nao aprovada. */
  private async cobrarAvulso(
    request: BillingChargeRequest,
    token: string,
    cliente: ClienteDeCobranca,
  ): Promise<BillingChargeOutcome> {
    const pix = cliente.defaultMethod === 'PIX';
    const expiraEm = new Date(
      Date.now() + PIX_EXPIRACAO_HORAS * 60 * 60 * 1_000,
    );

    const resposta = await this.pedir({
      method: 'POST',
      url: `${BASE_URL}/v1/payments`,
      headers: this.headers(token, request.idempotencyKey),
      body: JSON.stringify({
        transaction_amount: centavosParaReais(request.amountCents),
        description: 'MaWall - assinatura',
        payment_method_id: pix ? 'pix' : 'bolbradesco',
        external_reference: request.idempotencyKey,
        date_of_expiration: expiraEm.toISOString(),
        notification_url: this.notificationUrl(),
        payer: cliente.externalCustomerRef
          ? { type: 'customer', id: cliente.externalCustomerRef }
          : { email: cliente.payerEmail ?? 'financeiro@mawall.com.br' },
      }),
    });

    this.assertResposta(resposta.status);
    const corpo = corpoDe(resposta.body);
    if (!corpo) throw new BillingChargeProtocolError();

    const desfecho = this.desfechoDe(corpo, expiraEm);
    /*
     * PIX QUE VOLTA SEM COPIA-E-COLA E UMA COBRANCA QUE NAO EXISTE PARA QUEM
     * PAGA.
     *
     * Ela existe no provedor, o dinheiro pode ate chegar por outro caminho, e
     * o dono nao tem como pagar. Aceitar isso como `AWAITING_PAYMENT` deixaria
     * a fatura esperando por 24 h um pagamento que ninguem consegue fazer, e
     * so entao voltaria a ser cobravel. `MALFORMED` e ambiguo de proposito: a
     * cobranca PODE existir la, entao a reconciliacao decide antes de a
     * tentativa ser queimada.
     */
    if (desfecho.status === 'AWAITING_PAYMENT' && !desfecho.artifact) {
      throw new BillingChargeProtocolError();
    }
    return desfecho;
  }

  // ─────────────────────────────── leitura ─────────────────────────────────

  /** Traduz o corpo do provedor nos tres desfechos da porta. */
  private desfechoDe(corpo: Corpo, expiraEm?: Date): BillingChargeOutcome {
    const status = texto(corpo.status)?.toLowerCase() ?? '';
    const id = identificador(corpo.id);
    if (!id) throw new BillingChargeProtocolError();

    // `authorized` reserva limite; so a captura conclui o pagamento.
    // O contrato de AWAITING_PAYMENT exige artefato Pix/boleto e vencimento,
    // que uma autorizacao de cartao nao fornece. Mantemos a tentativa em
    // reconciliacao pelo erro de protocolo, sem quitar, recusar ou cobrar de
    // novo. `approved` com captura explicitamente falsa tambem e inconsistente.
    // https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/payment-management/capture-authorized-payment
    if (
      status === 'authorized' ||
      (status === 'approved' && corpo.captured === false)
    ) {
      throw new BillingChargeProtocolError();
    }

    if (status === 'approved') {
      return { status: 'SUCCEEDED', externalPaymentId: id };
    }

    if (STATUS_ESPERANDO.has(status)) {
      const artefato = this.artefatoDe(corpo);
      const prazo = this.prazoDe(corpo) ?? expiraEm;
      /*
       * Sem prazo legivel a cobranca ficaria esperando para sempre e a fatura
       * nunca voltaria a ser cobravel — o contrato da porta exige a data
       * justamente para isso. Ambiguo, entao `MALFORMED`.
       */
      if (!prazo) throw new BillingChargeProtocolError();
      return {
        status: 'AWAITING_PAYMENT',
        externalChargeId: id,
        expiresAt: prazo,
        artifact: artefato as never,
      };
    }

    /*
     * Todo o resto e recusa. `status_detail` e o codigo que o dono precisa ver
     * ("cartao sem limite" e diferente de "cartao bloqueado"), e ele nao
     * carrega dado pessoal — e vocabulario do provedor.
     */
    return {
      status: 'FAILED',
      failureCode:
        texto(corpo.status_detail) ?? `MERCADOPAGO_${status || 'UNKNOWN'}`,
    };
  }

  private artefatoDe(corpo: Corpo) {
    const transacao = corpoDe(
      corpoDe(corpo.point_of_interaction)?.transaction_data,
    );
    const qrText = texto(transacao?.qr_code);
    if (qrText) {
      return {
        kind: 'PIX' as const,
        qrText,
        qrImageUrl: texto(transacao?.qr_code_base64)
          ? `data:image/png;base64,${texto(transacao?.qr_code_base64)}`
          : null,
      };
    }

    const detalhes = corpoDe(corpo.transaction_details);
    const linha =
      texto(corpo.barcode) ?? texto(corpoDe(corpo.barcode)?.content);
    if (linha) {
      return {
        kind: 'BOLETO' as const,
        digitableLine: linha,
        url: texto(detalhes?.external_resource_url),
      };
    }
    return null;
  }

  private prazoDe(corpo: Corpo): Date | null {
    const bruto = texto(corpo.date_of_expiration);
    if (!bruto) return null;
    const data = new Date(bruto);
    return Number.isNaN(data.getTime()) ? null : data;
  }

  // ─────────────────────────────── plumbing ────────────────────────────────

  private headers(token: string, idempotencyKey?: string) {
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
    };
  }

  private notificationUrl(): string | undefined {
    return (
      this.config.get<string>('MERCADOPAGO_SAAS_WEBHOOK_URL', '') || undefined
    );
  }

  private tokenConfigurado(): string | null {
    return (
      this.config.get<string>('MERCADOPAGO_SAAS_ACCESS_TOKEN', '')?.trim() ||
      null
    );
  }

  private exigirToken(): string {
    const token = this.tokenConfigurado();
    if (!token) throw new BillingChargeProviderDisabledError();
    return token;
  }

  private assertPedido(request: BillingChargeRequest): void {
    if (
      !Number.isSafeInteger(request.amountCents) ||
      request.amountCents <= 0
    ) {
      throw new BillingChargeInvalidRequestError(
        'Valor de cobranca de mensalidade invalido.',
      );
    }
    if (!request.idempotencyKey?.trim()) {
      throw new BillingChargeInvalidRequestError(
        'Cobranca de mensalidade sem chave idempotente.',
      );
    }
  }

  /**
   * A TRADUCAO QUE IMPEDE UM ERRO DE TRANSPORTE DE VIRAR INADIMPLENCIA.
   *
   * Nenhum erro deste adapter sobe cru. `retryable` responde "adianta
   * retentar?" e nunca "houve efeito?" — e por isso 5xx e timeout viram
   * classes retentaveis (a mesma chave devolve o mesmo desfecho la), enquanto
   * 4xx ilegivel vira `MALFORMED`, que manda reconciliar ANTES de queimar a
   * tentativa.
   */
  private assertResposta(status: number): void {
    if (status >= 200 && status < 300) return;
    if (status === 408 || status === 504) throw new BillingChargeTimeoutError();
    if (status === 429 || status >= 500) {
      throw new BillingChargeUnavailableError();
    }
    if (status === 404) throw new BillingChargeNotFoundError();
    throw new BillingChargeProtocolError();
  }

  private async pedir(request: {
    method: 'GET' | 'POST';
    url: string;
    headers: Record<string, string>;
    body?: string;
  }) {
    try {
      return await this.http.request(request);
    } catch (error) {
      /*
       * O TRANSPORTE LANCA SEUS PROPRIOS ERROS, e nenhum deles pode escapar.
       *
       * `IntegrationAdapterError` (e qualquer coisa que o `fetch` decida
       * lancar) chegaria ao chamador como erro desconhecido, e
       * `chargeErrorDisposition` trataria como degrau de dunning uma cobranca
       * que pode ter sido capturada. `UNAVAILABLE` e a leitura conservadora:
       * retentavel, com consulta pela mesma chave antes.
       */
      if (error instanceof BillingChargeProviderDisabledError) throw error;
      throw new BillingChargeUnavailableError();
    }
  }

  private async clienteDoTenant(tenantId: string): Promise<ClienteDeCobranca> {
    const linha = await this.prisma.saasBillingCustomer.findFirst({
      where: { tenantId, provider: this.provider, status: 'ACTIVE' },
      select: {
        externalCustomerRef: true,
        credentialRef: true,
        defaultMethod: true,
      },
    });
    if (!linha) {
      /*
       * SEM MEIO CADASTRADO NAO HA COBRANCA — e a recusa e tipada e NAO
       * retentavel de proposito. O caminho de volta e o dono cadastrar um
       * cartao, nao o sistema tentar de novo em uma hora.
       */
      throw new BillingChargeInvalidRequestError(
        'Esta conta ainda nao cadastrou um meio de pagamento para a assinatura.',
      );
    }

    let cardId: string | null = null;
    if (linha.credentialRef) {
      try {
        cardId = await this.secrets.resolve(linha.credentialRef, {
          tenantId,
          branchId: '',
          provider: this.provider,
        });
      } catch {
        /*
         * Credencial ilegivel (cofre fora, chave trocada) e AMBIGUO em
         * relacao a cobranca, mas NAO em relacao a este passo: nada foi
         * enviado. `UNAVAILABLE` e retentavel e nao queima tentativa.
         */
        throw new BillingChargeUnavailableError();
      }
    }

    return {
      externalCustomerRef: linha.externalCustomerRef,
      cardId,
      defaultMethod: linha.defaultMethod,
      payerEmail: null,
    };
  }
}

type ClienteDeCobranca = {
  externalCustomerRef: string | null;
  /** Referencia opaca do cartao. O PAN nunca existe deste lado. */
  cardId: string | null;
  defaultMethod: 'CARD' | 'PIX' | 'BOLETO';
  payerEmail: string | null;
};
