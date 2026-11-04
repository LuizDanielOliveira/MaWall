import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DeliveryStatus,
  IntegrationConnectionStatus,
  Prisma,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AdapterRegistryService } from './adapter-registry.service';
// Mesma leitura de P2002 usada no espelho de avaliacoes: uma unica pergunta
// "a linha ja existe?" para todo o modulo de canal.
import { isUniqueViolation } from './channel-reviews.service';
import {
  IntegrationAdapterError,
  partnerDefinitelyRefused,
  type AdapterContext,
} from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  loadKillSwitchInput,
  resolveKillSwitch,
} from './integration-kill-switch';
import { integrationEffectBlocked } from './integration-kill-switch.service';

/**
 * Sob Demanda: entregador do PARCEIRO para uma entrega do NOSSO canal.
 *
 * O fluxo tem duas paradas de proposito — cotar e so depois chamar. O preco e
 * o ETA precisam estar na tela ANTES de o operador confirmar, porque quem paga
 * a corrida e a casa: um botao unico "chamar entregador" contrataria frete de
 * valor desconhecido.
 *
 * O QUE NAO SE NEGOCIA AQUI:
 * - O 202 do parceiro NAO e entregador alocado. Ele so confirma que o pedido
 *   de entregador entrou na fila. O status para em REQUESTED e SO o evento
 *   REQUEST_DRIVER_SUCCESS move para ASSIGNED. Marcar ASSIGNED no 202 faria a
 *   tela afirmar que tem motoboy a caminho de uma entrega que ninguem pegou.
 * - REQUEST_DRIVER_FAILED grava `failureReason` legivel: "falhou" sem motivo
 *   vira chamado de suporte sem resposta e a entrega parada na loja.
 * - Uma entrega tem no MAXIMO um pedido de entregador (unique em
 *   `deliveryOrderId`). Dois cliques simultaneos disputam a MESMA linha e o
 *   segundo perde — nunca dois motoboys no mesmo endereco.
 * - Cotacao vencida (`expiresAt` no passado) e recusada AQUI, antes de gastar
 *   uma chamada e um 4xx no parceiro.
 *
 * PAREDE CONHECIDA: Sob Demanda nao dispara no sandbox e o modulo Logistics
 * tem homologacao propria (sessao agendada com acesso remoto). Sem ela, as
 * chamadas voltam 403/404 e viram `{unavailable:true, reason}` tipado — a tela
 * mostra "indisponivel agora" com o motivo, nunca um sucesso inventado.
 */

/**
 * Contrato (1) da onda 3, pinado entre os agentes: os metodos vivem em
 * adapters/ifood.adapter.ts (outro agente e o dono do arquivo). Duck-typing
 * tipado local — metodo ausente degrada para indisponivel com motivo proprio.
 */
export type IfoodShippingCapable = {
  fetchDeliveryQuote?: (
    context: AdapterContext,
    input: PartnerQuoteInput,
  ) => Promise<PartnerQuote | PartnerUnavailable>;
  /**
   * REGISTRO DE PEDIDO EXTERNO — contrato (2) da onda 3, pinado entre os
   * agentes. Os dois metodos vivem em adapters/ifood.adapter.ts (outro agente
   * e o dono do arquivo) e sao consumidos aqui por duck-typing tipado: metodo
   * ausente degrada para uma parede com nome proprio
   * (`ADAPTER_WITHOUT_EXTERNAL_DELIVERY`), nunca para um sucesso inventado.
   *
   * A DIVISAO EM DOIS E DE PROPOSITO, e nao ceremonia:
   *
   * - `buildShippingExternalOrderPayload` e PURO. Ele traduz o dominio daqui
   *   (`ShippingExternalOrderInput`) para a forma que o parceiro cobra, sem
   *   tocar na rede. Isso deixa o core montar, auditar e RECUSAR antes de
   *   existir qualquer efeito do outro lado.
   * - `createShippingExternalOrder` e a unica coisa nesta feature que cria um
   *   pedido de verdade no parceiro. Por isso ela e chamada uma unica vez,
   *   depois de todas as recusas locais, e o `externalOrderId` que ela devolve
   *   e gravado ANTES de qualquer outra chamada — perder esse id significaria
   *   registrar o MESMO pedido duas vezes na tentativa seguinte.
   *
   * PRIMEIRA EXECUCAO REAL: em PRODUCAO, com o clique do dono. A loja de teste
   * do parceiro mobiliza entregador DE VERDADE, entao a sonda parou na
   * validacao (400) de proposito — o corpo nunca foi enviado completo. Cada
   * campo de `ShippingExternalOrderInput` saiu de uma reclamacao do parceiro
   * (a lista esta em `EXTERNAL_ORDER_FIELD_EVIDENCE`); nenhum foi inventado.
   */
  buildShippingExternalOrderPayload?: (
    input: ShippingExternalOrderInput,
  ) => ShippingExternalOrderPayload;
  createShippingExternalOrder?: (
    context: AdapterContext,
    payload: ShippingExternalOrderPayload,
  ) => Promise<PartnerExternalOrder | PartnerUnavailable>;
  /** 202 ASSINCRONO: aceitou o PEDIDO de entregador, nao alocou entregador. */
  requestDriver?: (
    context: AdapterContext,
    orderId: string,
    quoteId: string,
  ) => Promise<{ accepted: true }>;
  /**
   * `ok:false` NAO e falha: e o 400 `OrderStatusInvalid` provado por sonda —
   * "nao ha entregador nesse estado para cancelar". O mundo ja esta como o
   * operador queria, entao a linha local encerra como CANCELLED com o motivo
   * do parceiro registrado.
   */
  cancelRequestDriver?: (
    context: AdapterContext,
    orderId: string,
    reason?: string,
  ) => Promise<{ ok: boolean; reason?: string }>;
  fetchSafeDeliveryScore?: (
    context: AdapterContext,
    orderId: string,
  ) => Promise<PartnerSafeDelivery | PartnerUnavailable>;
};

export type PartnerUnavailable = { unavailable: true; reason: string };

export type PartnerQuoteInput =
  { orderId: string } | { latitude: number; longitude: number };

export type PartnerQuote = {
  quoteId: string;
  /** Null = o parceiro nao informou. Null NUNCA vira 0 (frete gratis e real). */
  feeCents: number | null;
  etaMinutes: number | null;
  expiresAt: string | null;
};

export type PartnerExternalOrder = {
  /** UUID do pedido no iFood — a chave dos eventos REQUEST_DRIVER_*. */
  externalOrderId: string;
  /** https://meupedido.ifood.com.br/{id} — o link que vai para o CLIENTE. */
  trackingUrl?: string | null;
};

/**
 * O corpo que o adapter monta. Opaco de proposito: a FORMA (nomes, nesting,
 * unidades) e do parceiro e do dono do adapter. O core so garante que os DADOS
 * existem e estao corretos — misturar as duas responsabilidades faria este
 * arquivo precisar de manutencao a cada mudanca de contrato do iFood.
 */
export type ShippingExternalOrderPayload = Record<string, unknown>;

/**
 * O que o parceiro exige para criar o pedido, em vocabulario NOSSO.
 *
 * EVIDENCIA, campo a campo — cada um saiu de um 400 da sonda de 2026-07-31 no
 * `POST /shipping/v1.0/merchants/{merchantId}/orders`, nesta ordem:
 *
 *   `Delivery is a required field`   -> `delivery` (endereco + coordenada)
 *   `Customer ... required`          -> `customer`
 *   `Items ... required`             -> `items`
 *   `MerchantFee`                    -> `merchantFeeCents`
 *   `DeliveryAddress`                -> `delivery.address`
 *   `Country`                        -> `delivery.address.country`
 *   `CountryCode`                    -> `customer.phone.countryCode`
 *   `AreaCode`                       -> `customer.phone.areaCode`
 *   `ID`                             -> `reference`
 *
 * A sonda PAROU ai, com um campo obrigatorio ainda faltando, porque completar
 * o corpo criaria um pedido REAL e mobilizaria um entregador REAL na loja de
 * teste. Nenhum campo aqui foi adivinhado: campo sem reclamacao nao entrou.
 */
export type ShippingExternalOrderInput = {
  /** `ID`: como este pedido se chama do nosso lado. */
  reference: { deliveryOrderId: string; code: string };
  quoteId: string;
  customer: {
    name: string;
    /** `CountryCode` + `AreaCode` sao cobrados SEPARADAMENTE pelo parceiro. */
    phone: { countryCode: string; areaCode: string; number: string };
  };
  delivery: {
    address: {
      street: string;
      number: string;
      complement: string | null;
      district: string | null;
      city: string;
      state: string;
      postalCode: string;
      /** `Country`: 'BR'. Constante, e nao campo de formulario — a integracao
       *  toda e brasileira (CEP de 8 digitos, UF, DDD). */
      country: string;
      /** A linha livre da entrega, para o parceiro exibir ao entregador. */
      formatted: string;
      latitude: number;
      longitude: number;
    };
  };
  items: ShippingExternalOrderItem[];
  /** `MerchantFee`: a taxa de entrega que a CASA cobrou do cliente, em
   *  centavos inteiros. Nunca 0 por conveniencia — 0 e "entrega gratis". */
  merchantFeeCents: number;
  /** Total do pedido em centavos inteiros. */
  totalCents: number;
};

export type ShippingExternalOrderItem = {
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  /**
   * SKU da casa. OPCIONAL do lado do parceiro
   * (`Unmarshal type error: ... field=items.externalCode` provou que o campo
   * existe, e string e nao e obrigatorio) e opcional aqui: produto sem SKU
   * cadastrado nao pode virar um codigo inventado so para preencher o corpo.
   *
   * O `id` do item NAO viaja daqui de proposito: o parceiro exige UUID e o
   * mesmo produto pode aparecer em duas linhas do pedido, o que produziria dois
   * itens com o mesmo id. O builder deriva um id por INDICE, que e unico e
   * estavel entre retentativas.
   */
  externalCode?: string | null;
};

export type PartnerSafeDelivery = {
  score: number | null;
  rules?: unknown;
};

/** QUOTED -> REQUESTED -> ASSIGNED | FAILED | CANCELLED. */
export type DriverRequestStatus =
  'QUOTED' | 'REQUESTED' | 'ASSIGNED' | 'FAILED' | 'CANCELLED';

export const DRIVER_REQUEST_STATUSES: readonly DriverRequestStatus[] = [
  'QUOTED',
  'REQUESTED',
  'ASSIGNED',
  'FAILED',
  'CANCELLED',
];

/**
 * Estados em que ainda existe um pedido de entregador VIVO: recotar ou chamar
 * de novo por cima deles e o caminho para dois motoboys.
 */
const LIVE_STATUSES: readonly DriverRequestStatus[] = ['REQUESTED', 'ASSIGNED'];

/** Entregas que ainda podem receber entregador. */
const QUOTABLE_DELIVERY_STATUSES: readonly DeliveryStatus[] = [
  DeliveryStatus.PENDING,
  DeliveryStatus.ASSIGNED,
];

export type DriverRequestView = {
  id: string;
  deliveryOrderId: string | null;
  connectionId: string;
  externalOrderId: string | null;
  /** Quando o pedido EXISTE no parceiro. Registrar nao e ter entregador. */
  externalOrderAt: string | null;
  quoteId: string | null;
  feeCents: number | null;
  etaMinutes: number | null;
  quoteExpiresAt: string | null;
  status: DriverRequestStatus;
  trackingUrl: string | null;
  failureReason: string | null;
  requestedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * O DADO que falta para registrar o pedido no parceiro.
 *
 * Nao e uma lista de mensagens: e um vocabulario fechado que a tela traduz e
 * transforma em CAMPO DE FORMULARIO. "Pedido incompleto" sem dizer o que falta
 * obriga o dono a adivinhar; "falta o numero do endereco" ele resolve em cinco
 * segundos, que e a diferenca entre a entrega sair e a entrega parar.
 */
export type ExternalOrderGap =
  | 'CUSTOMER_NAME'
  | 'PHONE'
  | 'STREET'
  | 'NUMBER'
  | 'DISTRICT'
  | 'CITY'
  | 'STATE'
  | 'POSTAL_CODE'
  | 'COORDINATES'
  | 'ITEMS'
  | 'ITEM_PRICE'
  | 'MERCHANT_FEE';

export const EXTERNAL_ORDER_GAPS: readonly ExternalOrderGap[] = [
  'CUSTOMER_NAME',
  'PHONE',
  'STREET',
  'NUMBER',
  'DISTRICT',
  'CITY',
  'STATE',
  'POSTAL_CODE',
  'COORDINATES',
  'ITEMS',
  'ITEM_PRICE',
  'MERCHANT_FEE',
];

/**
 * De qual reclamacao do parceiro cada exigencia saiu.
 *
 * Isto nao e documentacao decorativa: e a regra "campo sem reclamacao nao
 * entra" escrita em codigo, para que a proxima pessoa que quiser acrescentar
 * uma exigencia precise dizer QUEM pediu. Textos colhidos na sonda de
 * 2026-07-31 contra `POST /shipping/v1.0/merchants/{merchantId}/orders`, que
 * parou na validacao de proposito: completar o corpo criaria um pedido REAL e
 * mobilizaria um entregador REAL na loja de teste.
 *
 * ESTA LISTA E O ESPELHO DA VALIDACAO DO BUILDER (ifood.adapter.ts). Quando o
 * core deixa passar algo que o builder recusa, o dono recebe
 * `SHIPPING_EXTERNAL_ORDER_INCOMPLETE` — uma sigla sem campo — em vez do 409
 * com a lista que abre o formulario no lugar certo. Foi o que aconteceu com o
 * bairro: `Neighborhood is a required field` so apareceu na sonda depois, e
 * ate esta lista aprender, a tela aprovava e o registro morria adiante.
 */
export const EXTERNAL_ORDER_FIELD_EVIDENCE: Readonly<
  Record<ExternalOrderGap, string>
> = {
  CUSTOMER_NAME: "400 do parceiro: 'Customer' is a required field",
  PHONE: "400 do parceiro: 'CountryCode' / 'AreaCode' are required fields",
  STREET: "400 do parceiro: 'DeliveryAddress' is a required field",
  NUMBER: "400 do parceiro: 'DeliveryAddress' is a required field",
  DISTRICT: "400 do parceiro: 'Neighborhood is a required field'",
  CITY: "400 do parceiro: 'DeliveryAddress' is a required field",
  STATE: "400 do parceiro: 'DeliveryAddress' is a required field",
  POSTAL_CODE: "400 do parceiro: 'DeliveryAddress' is a required field",
  COORDINATES: "400 do parceiro: 'Delivery' is a required field",
  ITEMS: "400 do parceiro: 'Field Items min length is 1.'",
  ITEM_PRICE: "400 do parceiro: 'Field UnitPrice must be 0 or greater.'",
  MERCHANT_FEE: "400 do parceiro: 'Field MerchantFee must be 0 or greater.'",
};

/** O endereco estruturado que o operador completa na tela. */
export type ExternalOrderDraft = {
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  /** So digitos (55 + DDD + numero) depois de normalizado; null = invalido. */
  phone: string | null;
};

/**
 * O que a tela precisa saber ANTES de o operador clicar em confirmar.
 *
 * `required: false` significa que a entrega JA existe no parceiro (veio de um
 * pedido de canal) — nesse caso nao ha o que registrar e o formulario nem
 * aparece. Misturar os dois casos faria a tela pedir CEP para uma entrega do
 * iFood que ja tem endereco validado do outro lado.
 */
export type ExternalOrderRequirement = {
  required: boolean;
  /** Vazio = da para registrar. */
  missing: ExternalOrderGap[];
  draft: ExternalOrderDraft;
  /** A linha livre da entrega — referencia visivel ao lado do formulario. */
  addressLine: string;
  /** Telefone como esta na entrega, antes de qualquer normalizacao. */
  deliveryPhone: string | null;
  /** `null` = a entrega nao tem taxa registrada. NUNCA 0 por conveniencia. */
  merchantFeeCents: number | null;
  items: Array<{
    name: string;
    quantity: number;
    /** `null` = sem preco conhecido — vira o gap ITEM_PRICE. */
    unitPriceCents: number | null;
    /** SKU da casa quando existe; o parceiro trata como opcional. */
    externalCode: string | null;
  }>;
  externalOrderId: string | null;
  registeredAt: string | null;
};

export type QuoteResult =
  (PartnerQuote & { requestId: string }) | PartnerUnavailable;

/**
 * O estado que a Central de Rotas le.
 *
 * PLANO, e `null` quando nunca se pediu entregador para esta entrega — `null`
 * aqui e ESTADO normal, nao erro. O score do Safe Delivery entra como campo do
 * proprio pedido (`safeDeliveryScore`), e nao como um segundo objeto ao lado:
 * e assim que o tipo `ChannelDriverRequest` da tela le, e um envelope
 * `{request, safeDelivery}` faria a tela procurar `status` no lugar errado.
 * Sem leitura de score o campo e `null` — nunca 0, que seria "entrega
 * perigosa".
 */
export type DriverRequestStateResult =
  (DriverRequestView & { safeDeliveryScore: number | null }) | null;

@Injectable()
export class ChannelShippingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
  ) {}

  /**
   * Cota o frete do parceiro para uma entrega nossa.
   *
   * Grava a cotacao em `ChannelDriverRequest` (status QUOTED) porque o
   * `quoteId` precisa sobreviver ao request seguinte: sem persistir, o cliente
   * poderia mandar de volta um quoteId de outra entrega e a casa pagaria por
   * uma corrida que nunca cotou.
   */
  async quote(
    user: JwtPayload,
    input: { deliveryOrderId: string },
  ): Promise<QuoteResult> {
    const branchId = requireBranch(user);
    const delivery = await this.requireDelivery(
      user.tenantId,
      branchId,
      input.deliveryOrderId,
    );

    const existing = await this.prisma.channelDriverRequest.findFirst({
      where: { tenantId: user.tenantId, deliveryOrderId: delivery.id },
    });
    if (existing && isLive(existing.status)) {
      // Recotar por cima de um pedido vivo e o caminho direto para dois
      // motoboys: o operador cancela primeiro, com intencao explicita.
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE',
        message:
          'Esta entrega ja tem um pedido de entregador do parceiro em andamento.',
      });
    }
    if (!QUOTABLE_DELIVERY_STATUSES.includes(delivery.status)) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_DELIVERY_NOT_QUOTABLE',
        message:
          'So entregas pendentes ou atribuidas podem receber entregador do parceiro.',
      });
    }
    assertNoOwnCourier(delivery.courierId);

    const partner = await this.partner(
      user.tenantId,
      branchId,
      await this.connectionOfDelivery(
        user.tenantId,
        branchId,
        input.deliveryOrderId,
      ),
    );
    if (!partner) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_NO_CONNECTION',
        message: 'Esta loja não tem iFood ativo para chamar entregador.',
      });
    }
    if (typeof partner.adapter.fetchDeliveryQuote !== 'function') {
      return { unavailable: true, reason: 'ADAPTER_WITHOUT_SHIPPING' };
    }

    const externalOrderId =
      existing?.externalOrderId ??
      (await this.externalOrderIdOf(user.tenantId, branchId, delivery.orderId));

    let quote: PartnerQuote | PartnerUnavailable;
    try {
      quote = normalizeQuote(
        await partner.adapter.fetchDeliveryQuote(
          partner.context,
          // Exatamente as duas formas que o adapter aceita: `{orderId}` cota um
          // pedido que JA existe no parceiro; `{latitude, longitude}` cota o
          // destino a partir da loja — o caminho da entrega que nasceu aqui.
          externalOrderId
            ? { orderId: externalOrderId }
            : { latitude: delivery.latitude, longitude: delivery.longitude },
        ),
      );
    } catch (error) {
      return { unavailable: true, reason: shippingErrorCode(error) };
    }
    if ('unavailable' in quote) return quote;

    const data = {
      externalOrderId,
      // A conexao VIAJA com a cotacao. Sem isto, a linha reaproveitada guarda
      // a conexao da PRIMEIRA cotacao: quando a filial troca de aplicativo no
      // Portal (conexao A some, nasce B), `request()` compara a conexao ativa
      // com a gravada, nao bate, e devolve 409 CHANNEL_SHIPPING_NO_CONNECTION
      // para sempre — recotar, a unica acao da tela, nunca consertava o campo.
      connectionId: partner.connectionId,
      quoteId: quote.quoteId,
      feeCents: quote.feeCents,
      etaMinutes: quote.etaMinutes,
      quoteExpiresAt: quote.expiresAt ? new Date(quote.expiresAt) : null,
      status: 'QUOTED' satisfies DriverRequestStatus,
      // A cotacao nova apaga o fracasso anterior: a linha e reutilizada (uma
      // entrega, um pedido de entregador) e um `failureReason` velho ao lado
      // de uma cotacao nova mentiria sobre o estado atual.
      failureReason: null,
      requestedByUserId: user.sub,
    };
    if (!existing) {
      try {
        const created = await this.prisma.channelDriverRequest.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            deliveryOrderId: delivery.id,
            ...data,
          },
        });
        return { ...quote, requestId: created.id };
      } catch (error) {
        // `deliveryOrderId` e UNICO (uma entrega, um pedido de entregador) e
        // a leitura de `existing` la em cima nao tranca nada: dois tablets
        // cotando a MESMA entrega passam os dois pelo `existing == null` e o
        // segundo colide. Sem este ramo o operador recebia 500 cru e nao
        // sabia se cotou — e clicava de novo. A colisao e o sinal de que a
        // outra cotacao venceu a corrida: mesma resposta do guard de cima.
        if (!isUniqueViolation(error)) throw error;
        throw new ConflictException({
          code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE',
          message:
            'Esta entrega ja tem um pedido de entregador do parceiro em andamento.',
        });
      }
    }

    // updateMany CONDICIONADO ao estado, como `request()` e `cancel()` fazem —
    // e nao `update` cego. Entre o guard de `isLive` la em cima e esta escrita
    // houve duas consultas e uma chamada HTTP ao parceiro (~1s): nesse intervalo
    // outro operador pode ter chamado o entregador. Um `update` incondicional
    // rebaixaria a linha de REQUESTED para QUOTED e a tela voltaria a oferecer
    // o botao de chamar — DOIS motoboys no mesmo endereco, que e o unico erro
    // caro desta feature.
    const written = await this.prisma.channelDriverRequest.updateMany({
      where: {
        id: existing.id,
        tenantId: user.tenantId,
        status: { notIn: [...LIVE_STATUSES] },
      },
      data,
    });
    if (written.count !== 1) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE',
        message:
          'Esta entrega ja tem um pedido de entregador do parceiro em andamento.',
      });
    }

    return { ...quote, requestId: existing.id };
  }

  /**
   * Chama o entregador do parceiro com a cotacao gravada.
   *
   * Dois caminhos, decididos pelo que ja existe do lado de la:
   * - pedido que JA existe no parceiro (entrega veio de um pedido de canal):
   *   `requestDriver` -> 202;
   * - entrega que nasceu AQUI: registra o pedido externo com o `quoteId` e a
   *   resposta traz o UUID + o `trackingUrl`.
   *
   * Nos dois, o estado final e REQUESTED. ASSIGNED so vem por evento.
   */
  async request(
    user: JwtPayload,
    input: { deliveryOrderId: string; quoteId: string },
  ): Promise<{
    status: DriverRequestStatus;
    /** Id do pedido de entregador — e por ele que o cancelamento acontece. */
    id: string;
    trackingUrl: string | null;
    /** UUID do pedido no parceiro. Registrar NAO e ter entregador. */
    externalOrderId: string | null;
  }> {
    const branchId = requireBranch(user);
    const delivery = await this.requireDelivery(
      user.tenantId,
      branchId,
      input.deliveryOrderId,
    );

    const row = await this.prisma.channelDriverRequest.findFirst({
      where: { tenantId: user.tenantId, deliveryOrderId: delivery.id },
    });
    if (!row) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_QUOTE_REQUIRED',
        message: 'Cote o frete do parceiro antes de chamar o entregador.',
      });
    }
    if (isLive(row.status)) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE',
        message:
          'Esta entrega ja tem um pedido de entregador do parceiro em andamento.',
      });
    }
    if (!row.quoteId || row.quoteId !== input.quoteId) {
      // A cotacao que a tela mostrou tem de ser a que esta gravada: aceitar
      // outra faria a casa pagar um valor que ninguem viu antes de confirmar.
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_QUOTE_MISMATCH',
        message:
          'A cotacao mudou. Cote novamente antes de chamar o entregador.',
      });
    }
    if (row.quoteExpiresAt && row.quoteExpiresAt.getTime() <= Date.now()) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_QUOTE_EXPIRED',
        message:
          'A cotacao expirou. Cote novamente antes de chamar o entregador.',
      });
    }
    // Rechecado AQUI, e nao so na cotacao: entre cotar e confirmar cabe outro
    // tablet atribuindo a entrega a um entregador da casa.
    assertNoOwnCourier(delivery.courierId);

    const partner = await this.partner(
      user.tenantId,
      branchId,
      row.connectionId ?? undefined,
    );
    if (!partner || partner.connectionId !== row.connectionId) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_NO_CONNECTION',
        message: 'A conexao usada na cotacao nao esta mais ativa nesta filial.',
      });
    }

    // KILL SWITCH (matriz de autoridade) ANTES da reserva: chamar entregador
    // e ESCRITA no provedor com frete pago pela casa. `partner()` ja filtra o
    // STATUS (ACTIVE/DEGRADED), mas nunca consultava a matriz — uma conexao
    // rebaixada para modo espelho continuava mobilizando motoboy. O `cancel`
    // NAO passa por aqui de proposito: cancelar e a porta de SAIDA de um
    // efeito ja mobilizado, e trancar a saida durante um rebaixamento
    // deixaria a corrida viva sem ninguem daqui conseguir dispensa-la.
    const requestGate = resolveKillSwitch(
      await loadKillSwitchInput(this.prisma, {
        tenantId: user.tenantId,
        connectionId: partner.connectionId,
      }),
      'COMMAND_PROVIDER',
    );
    if (!requestGate.allowed) {
      throw integrationEffectBlocked('COMMAND_PROVIDER', requestGate.reason);
    }

    // Capability checada ANTES da reserva: "o adapter nao sabe fazer isso" nao
    // e um pedido em andamento, e reservar primeiro deixaria a entrega presa
    // em REQUESTED sem ninguem do outro lado.
    //
    // `requestDriver` e exigido nos DOIS caminhos: registrar o pedido externo
    // sem conseguir pedir entregador criaria um pedido no parceiro que nunca
    // vira entrega — lixo do outro lado que ninguem daqui consegue limpar.
    if (typeof partner.adapter.requestDriver !== 'function') {
      throw new ConflictException({
        code: 'ADAPTER_WITHOUT_SHIPPING',
        message: 'O parceiro nao expoe pedido de entregador nesta versao.',
      });
    }

    /**
     * A entrega nasceu AQUI: antes de pedir entregador e preciso CRIAR o
     * pedido no parceiro. Tudo o que pode recusar por dado faltando acontece
     * antes da reserva da linha — uma recusa de validacao nao pode deixar a
     * entrega presa em REQUESTED com ninguem do outro lado.
     */
    let externalOrderInput: ShippingExternalOrderInput | null = null;
    if (!row.externalOrderId) {
      if (
        typeof partner.adapter.buildShippingExternalOrderPayload !==
          'function' ||
        typeof partner.adapter.createShippingExternalOrder !== 'function'
      ) {
        throw new ConflictException({
          code: 'ADAPTER_WITHOUT_EXTERNAL_DELIVERY',
          message:
            'Ainda nao da para pedir entregador do parceiro para uma entrega criada aqui: esta versao da integracao nao registra pedido externo.',
        });
      }
      const requirement = await this.externalOrderRequirementOf(
        user.tenantId,
        branchId,
        delivery,
        row,
      );
      if (requirement.missing.length > 0) {
        // O 4xx CARREGA a lista. "Pedido incompleto" sozinho faria o dono
        // adivinhar qual dos doze campos o parceiro quer; com a lista, a tela
        // abre o formulario ja apontando para o campo que falta.
        throw new ConflictException({
          code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_INCOMPLETE',
          message:
            'Faltam dados obrigatorios da entrega para registrar o pedido no parceiro.',
          missing: requirement.missing,
        });
      }
      externalOrderInput = buildExternalOrderInput(delivery, row, requirement);
    }

    // Reserva a linha ANTES de falar com o parceiro: o segundo clique encontra
    // REQUESTED e para aqui, em vez de virar uma segunda corrida la fora.
    const claimed = await this.prisma.channelDriverRequest.updateMany({
      where: {
        id: row.id,
        tenantId: user.tenantId,
        status: { notIn: [...LIVE_STATUSES] },
      },
      data: { status: 'REQUESTED', failureReason: null },
    });
    if (claimed.count !== 1) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE',
        message:
          'Esta entrega ja tem um pedido de entregador do parceiro em andamento.',
      });
    }

    let trackingUrl: string | null = row.trackingUrl;
    let externalOrderId: string | null = row.externalOrderId;
    /**
     * Em qual das duas chamadas estamos.
     *
     * A distincao importa no `catch`: um erro sem resposta durante o REGISTRO
     * pode ter deixado um pedido criado no parceiro cujo id nunca chegou aqui.
     * Esse caso precisa de um aviso proprio, senao a tentativa seguinte
     * registra o MESMO pedido de novo e o cliente aparece duas vezes na loja.
     */
    let registering = false;
    try {
      if (!externalOrderId) {
        registering = true;
        const payload = partner.adapter.buildShippingExternalOrderPayload!(
          externalOrderInput!,
        );
        const registered = await partner.adapter.createShippingExternalOrder!(
          partner.context,
          payload,
        );
        if ('unavailable' in registered) {
          // Recusa EXPLICITA e tipada do parceiro: nada foi criado.
          throw new IntegrationAdapterError(
            registered.reason,
            registered.reason,
          );
        }
        externalOrderId = text(registered.externalOrderId, 191);
        if (!externalOrderId) {
          // 2xx sem id e pior que um 4xx: o pedido pode existir do outro lado e
          // nos ficamos sem a chave dos eventos REQUEST_DRIVER_* e do
          // cancelamento. Tratado como resposta NAO confirmada de proposito.
          throw new IntegrationAdapterError(
            'EXTERNAL_ORDER_WITHOUT_ID',
            'O parceiro registrou o pedido sem devolver o identificador.',
            // `retryable: true` NAO significa "pode tentar de novo": significa
            // que o parceiro NAO provou recusa. O default `false` cairia em
            // "recusado" e liberaria uma segunda tentativa que criaria o mesmo
            // pedido outra vez do outro lado.
            true,
          );
        }
        trackingUrl = normalizeTrackingUrl(registered.trackingUrl);
        // GRAVA ANTES DE PEDIR ENTREGADOR. Se `requestDriver` falhar depois, o
        // id continua aqui e a proxima tentativa cai no caminho de pedir
        // entregador — nunca em um SEGUNDO registro do mesmo pedido.
        await this.prisma.channelDriverRequest.updateMany({
          where: { id: row.id, tenantId: user.tenantId },
          data: { externalOrderId, trackingUrl, externalOrderAt: new Date() },
        });
        // A partir DAQUI o id e nosso: uma falha adiante (auditoria, pedido de
        // entregador) nao pode mais ser lida como "talvez tenha registrado".
        // Deixar o marcador ligado ate depois do audit faria uma falha de
        // auditoria mandar o dono conferir no Portal um pedido que ele ja tem
        // gravado aqui.
        registering = false;
        await this.audit.create({
          tenantId: user.tenantId,
          branchId,
          userId: user.sub,
          action: 'channel.shipping.external_order_registered',
          entity: 'ChannelDriverRequest',
          entityId: row.id,
          after: {
            deliveryOrderId: delivery.id,
            externalOrderId,
            trackingUrl,
            merchantFeeCents: externalOrderInput!.merchantFeeCents,
            totalCents: externalOrderInput!.totalCents,
          },
          metadata: { connectionId: partner.connectionId },
        });
      }
      await partner.adapter.requestDriver(
        partner.context,
        externalOrderId,
        row.quoteId,
      );
    } catch (error) {
      const reason = shippingErrorCode(error);
      // A DIFERENCA que decide tudo aqui nao e o erro — e o TIMEOUT.
      //
      // Recusa EXPLICITA do parceiro (4xx, `retryable=false`) prova que
      // ninguem foi mobilizado: a reserva volta atras com o motivo e o
      // operador pode tentar de novo. Ja um 5xx, um rate limit ou uma conexao
      // cortada NAO dizem nada — a corrida pode ter sido aceita sem a resposta
      // chegar. Marcar FAILED nesse caso liberaria um segundo pedido e
      // colocaria DOIS motoboys no mesmo endereco, que e o unico erro caro
      // desta feature. Entao a linha FICA em REQUESTED com o motivo escrito, e
      // quem resolve e o evento REQUEST_DRIVER_SUCCESS/FAILED do polling.
      if (!partnerDefinitelyRefused(error)) {
        await this.prisma.channelDriverRequest.updateMany({
          where: { id: row.id, tenantId: user.tenantId, status: 'REQUESTED' },
          data: {
            // Marca DIFERENTE quando o silencio caiu no REGISTRO: ali pode
            // haver um pedido criado no parceiro cujo id nunca chegou aqui, e
            // "tentar de novo" duplicaria o cliente na loja do iFood. A tela le
            // esta marca e manda conferir no Portal antes de repetir — o mesmo
            // dado, com a instrucao certa.
            failureReason: registering
              ? `RESPOSTA_NAO_CONFIRMADA_REGISTRO:${reason}`
              : `RESPOSTA_NAO_CONFIRMADA:${reason}`,
          },
        });
        this.announce(user.tenantId, branchId, delivery.id, 'REQUESTED');
        throw new ConflictException({
          code: registering
            ? 'CHANNEL_SHIPPING_EXTERNAL_ORDER_UNCONFIRMED'
            : 'CHANNEL_SHIPPING_REQUEST_UNCONFIRMED',
          message: registering
            ? 'Nao deu para confirmar o registro do pedido no parceiro. Confira no Portal antes de tentar de novo.'
            : 'Nao deu para confirmar o pedido de entregador com o parceiro. Aguarde o retorno antes de chamar outro.',
          reason,
        });
      }
      await this.prisma.channelDriverRequest.updateMany({
        where: { id: row.id, tenantId: user.tenantId, status: 'REQUESTED' },
        data: { status: 'FAILED', failureReason: reason },
      });
      this.announce(user.tenantId, branchId, delivery.id, 'FAILED');
      throw new ConflictException({
        // Recusa PROVADA no registro: nenhum pedido foi criado do outro lado —
        // o operador corrige o dado que o parceiro apontou e tenta de novo.
        // Dizer "recusou o entregador" aqui mandaria ele procurar por uma
        // corrida que nunca chegou a ser pedida.
        code: registering
          ? 'CHANNEL_SHIPPING_EXTERNAL_ORDER_REFUSED'
          : 'CHANNEL_SHIPPING_REQUEST_REFUSED',
        message: registering
          ? 'O parceiro recusou o registro do pedido.'
          : 'O parceiro recusou o pedido de entregador.',
        reason,
      });
    }

    await this.prisma.channelDriverRequest.updateMany({
      where: { id: row.id, tenantId: user.tenantId },
      data: { externalOrderId, trackingUrl },
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel.shipping.driver_requested',
      entity: 'ChannelDriverRequest',
      entityId: row.id,
      after: {
        deliveryOrderId: delivery.id,
        quoteId: row.quoteId,
        feeCents: row.feeCents,
        etaMinutes: row.etaMinutes,
        externalOrderId,
      },
      metadata: { connectionId: partner.connectionId },
    });
    this.announce(user.tenantId, branchId, delivery.id, 'REQUESTED');

    // REQUESTED, nao ASSIGNED: o 202 aceitou o PEDIDO, ninguem pegou a corrida.
    return { status: 'REQUESTED', id: row.id, trackingUrl, externalOrderId };
  }

  /** Cancela SO o entregador — a entrega continua viva na Central de Rotas. */
  async cancel(
    user: JwtPayload,
    requestId: string,
    rawReason?: string,
  ): Promise<{ ok: true; status: DriverRequestStatus }> {
    const branchId = requireBranch(user);
    // O motivo vem da query string: saneado aqui porque segue para o parceiro
    // e para a auditoria.
    const reason = text(rawReason, 255) ?? undefined;
    const row = await this.prisma.channelDriverRequest.findFirst({
      where: { id: requestId, tenantId: user.tenantId, branchId },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'CHANNEL_SHIPPING_REQUEST_NOT_FOUND',
        message: 'Pedido de entregador nao encontrado nesta filial.',
      });
    }
    if (!isLive(row.status)) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_REQUEST_NOT_LIVE',
        message: 'Este pedido de entregador nao esta em andamento.',
      });
    }

    const partner = await this.partnerOfRow(
      user.tenantId,
      branchId,
      row.connectionId,
    );
    /** Motivo do parceiro quando ele diz "nao havia entregador para dispensar". */
    let partnerNote: string | null = null;
    if (
      row.externalOrderId &&
      partner &&
      typeof partner.adapter.cancelRequestDriver === 'function'
    ) {
      try {
        const outcome = await partner.adapter.cancelRequestDriver(
          partner.context,
          row.externalOrderId,
          reason,
        );
        if (outcome && outcome.ok === false) {
          // NAO e falha: o parceiro respondeu que aquele pedido nao tem
          // entregador para dispensar. Encerrar a linha local e o certo — o
          // mundo ja esta como o operador pediu — mas o motivo fica escrito,
          // senao a tela sugere que a casa dispensou alguem que nunca existiu.
          partnerNote = text(outcome.reason, 255);
        }
      } catch (error) {
        // O parceiro recusou: NAO marcamos CANCELLED. Um cancelamento local
        // sem eco do outro lado deixaria um motoboy a caminho de uma entrega
        // que a tela diz estar cancelada.
        throw new ConflictException({
          code: 'CHANNEL_SHIPPING_CANCEL_REFUSED',
          message: 'O parceiro recusou o cancelamento do entregador.',
          reason: shippingErrorCode(error),
        });
      }
    } else if (row.externalOrderId) {
      throw new ConflictException(
        partner
          ? {
              code: 'ADAPTER_WITHOUT_SHIPPING',
              message:
                'O parceiro nao expoe cancelamento de entregador nesta versao.',
            }
          : {
              code: 'CHANNEL_SHIPPING_NO_CONNECTION',
              message:
                'O iFood desta entrega foi desligado. Ligue de novo para dispensar o entregador.',
            },
      );
    }

    await this.prisma.channelDriverRequest.updateMany({
      where: {
        id: row.id,
        tenantId: user.tenantId,
        status: { in: [...LIVE_STATUSES] },
      },
      data: {
        status: 'CANCELLED',
        failureReason: partnerNote ?? reason ?? null,
      },
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel.shipping.driver_cancelled',
      entity: 'ChannelDriverRequest',
      entityId: row.id,
      before: { status: row.status },
      after: { status: 'CANCELLED' },
      metadata: { deliveryOrderId: row.deliveryOrderId },
    });
    if (row.deliveryOrderId) {
      this.announce(user.tenantId, branchId, row.deliveryOrderId, 'CANCELLED');
    }
    return { ok: true, status: 'CANCELLED' };
  }

  /** Estado atual + rastreio + score do Safe Delivery quando houver. */
  async state(
    user: JwtPayload,
    deliveryOrderId: string,
  ): Promise<DriverRequestStateResult> {
    const branchId = requireBranch(user);
    const row = await this.prisma.channelDriverRequest.findFirst({
      where: { tenantId: user.tenantId, branchId, deliveryOrderId },
    });
    // Nunca houve pedido de entregador para esta entrega: `null` e a resposta,
    // e a tela trata como estado normal ("chamar entregador do iFood").
    if (!row) return null;

    let safeDelivery: PartnerSafeDelivery | PartnerUnavailable | null = null;
    // Score so faz sentido com pedido VIVO no parceiro: consultar um pedido
    // encerrado gastaria chamada para exibir um numero sem uso.
    if (row.externalOrderId && isLive(row.status)) {
      const partner = await this.partnerOfRow(
        user.tenantId,
        branchId,
        row.connectionId,
      );
      if (
        !partner ||
        typeof partner.adapter.fetchSafeDeliveryScore !== 'function'
      ) {
        safeDelivery = {
          unavailable: true,
          reason: 'ADAPTER_WITHOUT_SHIPPING',
        };
      } else {
        try {
          safeDelivery = normalizeSafeDelivery(
            await partner.adapter.fetchSafeDeliveryScore(
              partner.context,
              row.externalOrderId,
            ),
          );
        } catch (error) {
          safeDelivery = {
            unavailable: true,
            reason: shippingErrorCode(error),
          };
        }
      }
    }
    return {
      ...toView(row),
      // Indisponivel (403, sem modulo, 200 com corpo null) vira `null`: a tela
      // nao mostra score nenhum, em vez de mostrar um numero inventado.
      safeDeliveryScore:
        safeDelivery && !('unavailable' in safeDelivery)
          ? safeDelivery.score
          : null,
    };
  }

  /**
   * O que ainda falta para REGISTRAR o pedido no parceiro.
   *
   * Existe como leitura propria — e nao escondido dentro do erro do confirmar
   * — porque o dono precisa ver o buraco ANTES de clicar. Descobrir que falta o
   * CEP depois de cotar queima a cotacao (ela vale minutos) e obriga a repetir
   * tudo com o cliente na linha.
   */
  async externalOrder(
    user: JwtPayload,
    deliveryOrderId: string,
  ): Promise<ExternalOrderRequirement> {
    const branchId = requireBranch(user);
    const delivery = await this.requireDelivery(
      user.tenantId,
      branchId,
      deliveryOrderId,
    );
    const row = await this.prisma.channelDriverRequest.findFirst({
      where: { tenantId: user.tenantId, branchId, deliveryOrderId },
    });
    return this.externalOrderRequirementOf(
      user.tenantId,
      branchId,
      delivery,
      row,
    );
  }

  /**
   * Grava o endereco estruturado que o operador completou na tela.
   *
   * Exige a linha do pedido de entregador (ou seja: cotar primeiro). Nao e
   * burocracia — a linha e o que amarra estes dados a UMA conexao e a UMA
   * cotacao. Criar linha aqui exigiria inventar um `status` que nao existe no
   * ciclo de vida (QUOTED sem cotacao seria mentira na pilula da Central).
   *
   * Recusa alterar dados de um pedido que JA foi registrado no parceiro: o que
   * saiu daqui saiu, e reescrever o campo daria a impressao de ter corrigido um
   * endereco que o entregador ja recebeu errado.
   */
  async saveExternalOrder(
    user: JwtPayload,
    deliveryOrderId: string,
    input: Partial<ExternalOrderDraft>,
  ): Promise<ExternalOrderRequirement> {
    const branchId = requireBranch(user);
    const delivery = await this.requireDelivery(
      user.tenantId,
      branchId,
      deliveryOrderId,
    );
    const row = await this.prisma.channelDriverRequest.findFirst({
      where: { tenantId: user.tenantId, branchId, deliveryOrderId },
    });
    if (!row) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_QUOTE_REQUIRED',
        message: 'Cote o frete do parceiro antes de completar os dados.',
      });
    }
    if (row.externalOrderId) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_ALREADY_REGISTERED',
        message:
          'Este pedido ja foi registrado no parceiro; os dados enviados nao mudam mais.',
      });
    }

    // Campo PREENCHIDO que a normalizacao nao consegue usar e recusado com
    // nome, e nao gravado como null.
    //
    // A diferenca importa: campo vazio e "ainda nao preenchi"; "SPP" no estado
    // ou "99999-0000" no telefone e o dono tendo digitado algo que ele acredita
    // valido. Gravar null nos dois casos faria o campo voltar sozinho ao valor
    // antigo na tela, sem nenhum aviso — o dono sairia achando que salvou o
    // telefone novo e o entregador ligaria para o numero velho.
    const invalid: ExternalOrderGap[] = [];
    if (text(input.state, 8) && !normalizeStateCode(input.state)) {
      invalid.push('STATE');
    }
    if (text(input.postalCode, 16) && !normalizePostalCode(input.postalCode)) {
      invalid.push('POSTAL_CODE');
    }
    if (text(input.phone, 32) && !normalizeBrazilPhone(input.phone)) {
      invalid.push('PHONE');
    }
    if (invalid.length > 0) {
      throw new BadRequestException({
        code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_INVALID',
        message: 'Alguns dados do pedido nao estao em formato utilizavel.',
        invalid,
      });
    }

    // Normalizacao ANTES de gravar: o telefone vira digitos aqui, uma vez, em
    // vez de a cada leitura. E o vazio volta a ser NULL — gravar "" faria a
    // validacao aprovar um endereco sem numero.
    const written = await this.prisma.channelDriverRequest.updateMany({
      where: {
        id: row.id,
        tenantId: user.tenantId,
        // Um pedido VIVO ja mandou (ou esta mandando) estes dados: reescrever
        // por baixo mudaria o que a tela mostra sem mudar o que o parceiro tem.
        status: { notIn: [...LIVE_STATUSES] },
      },
      data: {
        addressStreet: text(input.street, 191),
        addressNumber: text(input.number, 32),
        addressComplement: text(input.complement, 191),
        addressDistrict: text(input.district, 120),
        addressCity: text(input.city, 120),
        addressState: normalizeStateCode(input.state),
        addressPostalCode: normalizePostalCode(input.postalCode),
        customerPhone: digitsOf(normalizeBrazilPhone(input.phone)),
      },
    });
    if (written.count !== 1) {
      throw new ConflictException({
        code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE',
        message:
          'Esta entrega ja tem um pedido de entregador do parceiro em andamento.',
      });
    }

    const refreshed = await this.prisma.channelDriverRequest.findFirst({
      where: { id: row.id, tenantId: user.tenantId, branchId },
    });
    return this.externalOrderRequirementOf(
      user.tenantId,
      branchId,
      delivery,
      refreshed,
    );
  }

  /** Junta entrega + rascunho gravado + itens com preco e conta o que falta. */
  private async externalOrderRequirementOf(
    tenantId: string,
    branchId: string,
    delivery: DeliveryForExternalOrder,
    row: ExternalOrderRow | null,
  ): Promise<ExternalOrderRequirement> {
    // A entrega ja existe no parceiro quando ela NASCEU la (pedido de canal) ou
    // quando este fluxo ja a registrou. Nos dois casos nao ha o que preencher.
    const externalOrderId =
      row?.externalOrderId ??
      (await this.externalOrderIdOf(tenantId, branchId, delivery.orderId));
    const items = await this.externalOrderItems(tenantId, branchId, delivery);
    const draft: ExternalOrderDraft = {
      street: row?.addressStreet ?? null,
      number: row?.addressNumber ?? null,
      complement: row?.addressComplement ?? null,
      // O bairro da entrega serve de ponto de partida: ele ja e um campo
      // estruturado nossa, ao contrario do resto do endereco.
      district: row?.addressDistrict ?? text(delivery.neighborhood, 120),
      city: row?.addressCity ?? null,
      state: row?.addressState ?? null,
      postalCode: row?.addressPostalCode ?? null,
      // Sem rascunho, vale o telefone da entrega — normalizado, para a tela ver
      // desde o inicio se ele passa (DDD presente) ou nao.
      phone:
        row?.customerPhone ?? digitsOf(normalizeBrazilPhone(delivery.phone)),
    };
    const required = !externalOrderId;
    return {
      required,
      // Entrega que ja existe no parceiro nao tem o que faltar: listar campos
      // ali faria a tela pedir CEP para um pedido do iFood que ja foi entregue
      // uma vez com aquele endereco.
      missing: required
        ? collectExternalOrderGaps({
            customerName: delivery.customerName,
            latitude: delivery.latitude,
            longitude: delivery.longitude,
            merchantFeeCents: delivery.deliveryFeeCents,
            draft,
            items,
          })
        : [],
      draft,
      addressLine: delivery.addressLine,
      deliveryPhone: delivery.phone,
      merchantFeeCents: delivery.deliveryFeeCents,
      items,
      externalOrderId,
      registeredAt: row?.externalOrderAt?.toISOString() ?? null,
    };
  }

  /**
   * Os itens COM preco.
   *
   * A `DeliveryOrder` guarda `[{name, qty}]` — sem valor. O preco de verdade
   * esta no pedido interno, e e de la que ele vem: repetir o preco no Json da
   * entrega criaria uma segunda fonte que diverge no primeiro desconto.
   *
   * Sem pedido interno (entrega avulsa), os itens voltam com `unitPriceCents:
   * null` e viram o gap ITEM_PRICE. Inventar um rateio do total pelos itens
   * mandaria numeros errados para o parceiro com cara de certos.
   */
  private async externalOrderItems(
    tenantId: string,
    branchId: string,
    delivery: DeliveryForExternalOrder,
  ): Promise<ExternalOrderRequirement['items']> {
    if (delivery.orderId) {
      const lines = await this.prisma.orderItem.findMany({
        where: {
          tenantId,
          branchId,
          orderId: delivery.orderId,
          // Item cancelado saiu da conta do cliente; manda-lo faria o total do
          // parceiro nao bater com o que a casa cobrou.
          cancelledAt: null,
        },
        select: {
          quantity: true,
          unitPriceCents: true,
          product: { select: { name: true, sku: true } },
          modifiers: { select: { priceCents: true, quantity: true } },
        },
        orderBy: { createdAt: 'asc' },
      });
      if (lines.length > 0) {
        return lines.map((line) => ({
          name: text(line.product?.name, 120) ?? 'Item',
          quantity: line.quantity,
          externalCode: text(line.product?.sku, 100),
          // O complemento escolhido ENTRA no preco unitario: sem ele, o item
          // com adicionais chega mais barato do que o cliente pagou e a soma
          // nao fecha com o total.
          unitPriceCents:
            line.unitPriceCents +
            line.modifiers.reduce(
              (sum, modifier) => sum + modifier.priceCents * modifier.quantity,
              0,
            ),
        }));
      }
    }
    return jsonDeliveryItems(delivery.items);
  }

  private announce(
    tenantId: string,
    branchId: string,
    deliveryOrderId: string,
    status: DriverRequestStatus,
  ) {
    try {
      this.realtime.emitToBranch(tenantId, branchId, 'delivery.updated', {
        deliveryOrderId,
        driverRequestStatus: status,
      });
    } catch {
      /* o refetch periodico da Central de Rotas cobre a perda do aviso */
    }
  }

  private async requireDelivery(
    tenantId: string,
    branchId: string,
    deliveryOrderId: string,
  ) {
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { id: deliveryOrderId, tenantId, branchId },
      select: {
        id: true,
        orderId: true,
        // `ID` do pedido externo: o parceiro pede um identificador NOSSO, e o
        // codigo da entrega ("#D-1042") e o que o operador ve na tela e o que
        // ele vai procurar quando ligar para o suporte do iFood.
        code: true,
        status: true,
        // Sem este campo nao ha como saber que a entrega JA tem entregador da
        // casa — e `ASSIGNED` (que e cotavel) significa exatamente isso.
        courierId: true,
        customerName: true,
        phone: true,
        addressLine: true,
        neighborhood: true,
        latitude: true,
        longitude: true,
        totalCents: true,
        // `MerchantFee` do pedido externo. `null` = a filial nunca calculou
        // taxa (endereco da loja sem coordenada) — e permanece null, porque um
        // 0 aqui diria ao parceiro que a casa entrega de graca.
        deliveryFeeCents: true,
        // Plano B dos itens: a entrega guarda `[{name, qty}]` sem preco. Serve
        // para NOMEAR o que falta, nunca para inventar valor.
        items: true,
      },
    });
    if (!delivery) {
      throw new NotFoundException({
        code: 'CHANNEL_SHIPPING_DELIVERY_NOT_FOUND',
        message: 'Entrega nao encontrada nesta filial.',
      });
    }
    return delivery;
  }

  /** Pedido do parceiro por tras desta entrega, quando ela veio de um canal. */
  private async externalOrderIdOf(
    tenantId: string,
    branchId: string,
    orderId: string | null,
  ): Promise<string | null> {
    if (!orderId) return null;
    const link = await this.prisma.channelOrderLink.findFirst({
      where: { tenantId, branchId, orderId },
      select: { externalId: true },
    });
    return link?.externalId ?? null;
  }

  /** Conexao ativa do parceiro nesta filial + adapter, ou null. */
  /** Com marcas ha uma loja por marca: a entrega diz qual conexao responde. */
  private async connectionOfDelivery(
    tenantId: string,
    branchId: string,
    deliveryOrderId: string,
  ) {
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { id: deliveryOrderId, tenantId, branchId },
      select: { orderId: true },
    });
    if (!delivery?.orderId) return undefined;
    const link = await this.prisma.channelOrderLink.findFirst({
      where: { orderId: delivery.orderId, tenantId, branchId },
      select: { connectionId: true },
    });
    if (link?.connectionId) return link.connectionId;
    // Pedido proprio chama o entregador pela loja dele. Sem conexao nessa loja
    // e recusa: o iFood de uma marca nao responde pelo pedido de outra.
    const order = await this.prisma.order.findFirst({
      where: { id: delivery.orderId, tenantId, branchId },
      select: { brandId: true },
    });
    const own = await this.prisma.integrationConnection.findFirst({
      where: {
        tenantId,
        branchId,
        provider: 'ifood',
        brandId: order?.brandId ?? null,
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return own?.id ?? null;
  }

  /**
   * Conexao desligada e ligada de novo: a corrida continua na mesma loja do
   * iFood, agora sob a conexao nova. A cotacao nao passa por aqui: o preco foi
   * dado para aquela conexao e so vale nela.
   */
  private async partnerOfRow(
    tenantId: string,
    branchId: string,
    connectionId: string | null,
  ) {
    const same = await this.partner(
      tenantId,
      branchId,
      connectionId ?? undefined,
    );
    if (same || !connectionId) return same;
    const old = await this.prisma.integrationConnection.findFirst({
      where: { id: connectionId, tenantId, branchId },
      select: { config: true },
    });
    const merchantId = (old?.config as { merchantId?: unknown } | null)
      ?.merchantId;
    if (typeof merchantId !== 'string' || !merchantId) return null;
    const successor = await this.prisma.integrationConnection.findFirst({
      where: {
        tenantId,
        branchId,
        provider: 'ifood',
        config: { path: ['merchantId'], equals: merchantId },
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return successor ? this.partner(tenantId, branchId, successor.id) : null;
  }

  private async partner(
    tenantId: string,
    branchId: string,
    connectionId?: string | null,
  ) {
    if (connectionId === null) return null;
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        tenantId,
        branchId,
        provider: 'ifood',
        ...(connectionId ? { id: connectionId } : {}),
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!connection) return null;
    try {
      const adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      ) as unknown as IfoodShippingCapable;
      return {
        connectionId: connection.id,
        adapter,
        context: this.connections.context(connection),
      };
    } catch {
      // Versao divergente ou config invalida: indisponivel, nunca 500.
      return null;
    }
  }
}

function isLive(status: string): boolean {
  return LIVE_STATUSES.includes(status as DriverRequestStatus);
}

/**
 * Entregador do parceiro E entregador da casa na MESMA entrega e a duplicidade
 * que ninguem percebe ate as duas motos chegarem no mesmo endereco.
 *
 * `DeliveryStatus.ASSIGNED` significa "atribuida a um entregador, ainda na
 * loja" e continua cotavel de proposito (o operador pode preferir o parceiro e
 * so entao liberar o entregador da casa) — mas nao sem desfazer a atribuicao
 * antes. Por isso a checagem e por `courierId`, e nao por status.
 */
export function assertNoOwnCourier(courierId: string | null | undefined) {
  if (!courierId) return;
  throw new ConflictException({
    code: 'CHANNEL_SHIPPING_OWN_COURIER_ASSIGNED',
    message:
      'Esta entrega ja esta com um entregador da casa. Tire a atribuicao antes de chamar o entregador do parceiro.',
  });
}

export function toView(row: {
  id: string;
  deliveryOrderId: string | null;
  connectionId: string;
  externalOrderId: string | null;
  externalOrderAt?: Date | null;
  quoteId: string | null;
  feeCents: number | null;
  etaMinutes: number | null;
  quoteExpiresAt: Date | null;
  status: string;
  trackingUrl: string | null;
  failureReason: string | null;
  requestedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}): DriverRequestView {
  return {
    id: row.id,
    deliveryOrderId: row.deliveryOrderId,
    connectionId: row.connectionId,
    externalOrderId: row.externalOrderId,
    externalOrderAt: row.externalOrderAt?.toISOString() ?? null,
    quoteId: row.quoteId,
    feeCents: row.feeCents,
    etaMinutes: row.etaMinutes,
    quoteExpiresAt: row.quoteExpiresAt?.toISOString() ?? null,
    status: (DRIVER_REQUEST_STATUSES.includes(row.status as DriverRequestStatus)
      ? row.status
      : 'FAILED') as DriverRequestStatus,
    trackingUrl: row.trackingUrl,
    failureReason: row.failureReason,
    requestedByUserId: row.requestedByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Cotacao crua -> cotacao tipada. Sem `quoteId` nao ha cotacao: devolver um
 * preco sem a chave faria a tela mostrar um valor que nao da para contratar.
 */
export function normalizeQuote(
  raw: unknown,
): PartnerQuote | PartnerUnavailable {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { unavailable: true, reason: 'QUOTE_MALFORMED' };
  }
  const entry = raw as Record<string, unknown>;
  if (entry.unavailable === true) {
    return {
      unavailable: true,
      reason: text(entry.reason, 120) ?? 'NO_COVERAGE',
    };
  }
  const quoteId = text(entry.quoteId, 191);
  if (!quoteId) return { unavailable: true, reason: 'QUOTE_WITHOUT_ID' };
  return {
    quoteId,
    feeCents: safeCents(entry.feeCents),
    etaMinutes: safeMinutes(entry.etaMinutes),
    expiresAt: isoOrNull(entry.expiresAt),
  };
}

export function normalizeSafeDelivery(
  raw: unknown,
): PartnerSafeDelivery | PartnerUnavailable {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { unavailable: true, reason: 'SAFE_DELIVERY_MALFORMED' };
  }
  const entry = raw as Record<string, unknown>;
  if (entry.unavailable === true) {
    return {
      unavailable: true,
      reason: text(entry.reason, 120) ?? 'SAFE_DELIVERY_UNAVAILABLE',
    };
  }
  const score = finiteNumber(entry.score);
  return {
    score,
    ...(entry.rules === undefined ? {} : { rules: entry.rules }),
  };
}

/**
 * So o rastreio oficial do parceiro entra na tela. A URL vai para um link que
 * o operador manda ao CLIENTE — aceitar qualquer host transformaria uma
 * resposta do parceiro em vetor de phishing com o nome do restaurante.
 */
export function normalizeTrackingUrl(value: unknown): string | null {
  const raw = text(value, 500);
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  return host === 'ifood.com.br' || host.endsWith('.ifood.com.br')
    ? parsed.toString()
    : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/* ------------------------------------------------------------------ *
 * REGISTRO DE PEDIDO EXTERNO — normalizacao, lacunas e montagem      *
 * ------------------------------------------------------------------ */

/** A parte da entrega que o registro de pedido externo consome. */
export type DeliveryForExternalOrder = {
  id: string;
  orderId: string | null;
  code: string;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  latitude: number;
  longitude: number;
  totalCents: number;
  deliveryFeeCents: number | null;
  items: unknown;
};

/** A parte da linha de pedido de entregador que guarda o rascunho. */
export type ExternalOrderRow = {
  externalOrderId: string | null;
  externalOrderAt?: Date | null;
  addressStreet?: string | null;
  addressNumber?: string | null;
  addressComplement?: string | null;
  addressDistrict?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  addressPostalCode?: string | null;
  customerPhone?: string | null;
  quoteId?: string | null;
};

/** UFs brasileiras. Lista fechada: "SÃ" nao e estado e nao pode virar payload. */
const BRAZIL_STATES = new Set([
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
]);

/** `Country` do parceiro. Constante: a integracao inteira e brasileira. */
export const EXTERNAL_ORDER_COUNTRY = 'BR';
/** `CountryCode` do telefone (o parceiro cobra separado do `AreaCode`). */
export const EXTERNAL_ORDER_PHONE_COUNTRY_CODE = '55';

/**
 * Telefone brasileiro -> partes que o parceiro cobra separadamente.
 *
 * O 400 da sonda pediu `CountryCode` E `AreaCode` como campos distintos, entao
 * "(11) 99999-0000" precisa virar `{55, 11, 999990000}` antes de sair daqui —
 * mandar a string bonita faria o parceiro recusar por falta de DDD.
 *
 * `null` significa "nao da para usar este telefone": DDD ausente, digitos de
 * menos, celular que nao comeca com 9. Devolver algo parecido seria pior que
 * devolver nada — o entregador ligaria para um numero que nao existe.
 */
export function normalizeBrazilPhone(value: unknown): {
  countryCode: string;
  areaCode: string;
  number: string;
} | null {
  const raw = typeof value === 'string' ? value : '';
  let digits = raw.replace(/\D+/g, '');
  if (!digits) return null;
  // Prefixo internacional so e removido quando o que sobra tem tamanho de
  // telefone: um fixo de 10 digitos que por acaso comeca com "55" (DDD 55, Rio
  // Grande do Sul) nao pode perder o proprio DDD.
  if (digits.length > 11 && digits.startsWith('55')) digits = digits.slice(2);
  if (digits.length !== 10 && digits.length !== 11) return null;
  const areaCode = digits.slice(0, 2);
  const number = digits.slice(2);
  // DDD brasileiro comeca em 11. "01" e "09" vem de quem digitou o zero da
  // operadora antes do DDD.
  if (Number(areaCode) < 11) return null;
  // Celular tem 9 digitos e comeca com 9; fixo tem 8 e comeca de 2 a 5.
  if (number.length === 9 && !number.startsWith('9')) return null;
  if (number.length === 8 && !/^[2-5]/.test(number)) return null;
  return {
    countryCode: EXTERNAL_ORDER_PHONE_COUNTRY_CODE,
    areaCode,
    number,
  };
}

/** As partes de volta em digitos corridos, que e como a coluna guarda. */
function digitsOf(
  phone: { countryCode: string; areaCode: string; number: string } | null,
): string | null {
  return phone ? `${phone.countryCode}${phone.areaCode}${phone.number}` : null;
}

/** CEP com 8 digitos. Sete ou nove digitos nao sao "quase" — sao invalidos. */
export function normalizePostalCode(value: unknown): string | null {
  const digits = (typeof value === 'string' ? value : '').replace(/\D+/g, '');
  return digits.length === 8 ? digits : null;
}

/** UF em duas letras maiusculas, dentro da lista fechada. */
export function normalizeStateCode(value: unknown): string | null {
  const raw = (typeof value === 'string' ? value : '').trim().toUpperCase();
  return BRAZIL_STATES.has(raw) ? raw : null;
}

/**
 * Itens do Json da entrega — o plano B, sem preco.
 *
 * Eles existem para NOMEAR o que falta na tela ("2× X-Salada sem preco"), nao
 * para virar payload: `unitPriceCents` fica null de proposito e a validacao
 * recusa. Um rateio do total pelos itens produziria numeros errados com cara
 * de certos, que e a pior forma de errar aqui.
 */
export function jsonDeliveryItems(
  raw: unknown,
): ExternalOrderRequirement['items'] {
  if (!Array.isArray(raw)) return [];
  const items: ExternalOrderRequirement['items'] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const name = text(row.name, 120);
    if (!name) continue;
    const quantity = finiteNumber(row.qty ?? row.quantity);
    items.push({
      name,
      quantity: quantity !== null && quantity > 0 ? Math.round(quantity) : 1,
      unitPriceCents: null,
      externalCode: null,
    });
  }
  return items;
}

/**
 * O que falta para o parceiro aceitar o pedido.
 *
 * Ordem estavel (`EXTERNAL_ORDER_GAPS`) porque a tela renderiza a lista na
 * ordem recebida: uma ordem que muda a cada leitura faria os campos dancarem
 * embaixo do dedo do operador.
 *
 * FUNCAO PURA de proposito — e a regra de negocio mais cara desta feature
 * (payload incompleto = pedido recusado com o cliente esperando) e precisa ser
 * testavel sem banco, sem rede e sem parceiro.
 */
export function collectExternalOrderGaps(input: {
  customerName: string | null;
  latitude: number | null;
  longitude: number | null;
  merchantFeeCents: number | null;
  draft: ExternalOrderDraft;
  items: ExternalOrderRequirement['items'];
}): ExternalOrderGap[] {
  const gaps = new Set<ExternalOrderGap>();
  if (!text(input.customerName, 191)) gaps.add('CUSTOMER_NAME');
  if (!normalizeBrazilPhone(input.draft.phone)) gaps.add('PHONE');
  if (!text(input.draft.street, 191)) gaps.add('STREET');
  // Numero e o campo que o endereco de texto livre quase sempre perde, e o que
  // faz o entregador rodar na quadra. Aceita "S/N" porque endereco sem numero
  // existe de verdade — o que nao existe e o campo vazio.
  if (!text(input.draft.number, 32)) gaps.add('NUMBER');
  // Bairro e obrigatorio do lado de la (`Neighborhood is a required field`) e
  // opcional do lado de ca. Inventar um mandaria o entregador para a rua certa
  // do bairro errado, que e o erro que ninguem percebe ate a moto rodar.
  if (!text(input.draft.district, 120)) gaps.add('DISTRICT');
  if (!text(input.draft.city, 120)) gaps.add('CITY');
  if (!normalizeStateCode(input.draft.state)) gaps.add('STATE');
  if (!normalizePostalCode(input.draft.postalCode)) gaps.add('POSTAL_CODE');
  if (
    !Number.isFinite(input.latitude ?? NaN) ||
    !Number.isFinite(input.longitude ?? NaN) ||
    // 0,0 e o Golfo da Guine — o valor que sobra quando a entrega nasceu sem
    // geocodificacao (a coluna e Float NOT NULL, entao null nao existe la). O
    // parceiro ACEITA 0,0; quem tem de barrar somos nos, porque um entregador
    // despachado para 0,0 e um entregador perdido.
    (input.latitude === 0 && input.longitude === 0)
  ) {
    gaps.add('COORDINATES');
  }
  // `Field Items min length is 1.` e `Field Quantity must be greater than 0.`:
  // item sem nome ou com quantidade fracionaria nem desserializa do lado de la.
  if (
    input.items.length === 0 ||
    input.items.some(
      (item) =>
        !item.name.trim() ||
        !Number.isInteger(item.quantity) ||
        item.quantity <= 0,
    )
  ) {
    gaps.add('ITEMS');
  }
  // `null` NAO vira 0: taxa desconhecida e taxa desconhecida. Um 0 aqui diria
  // ao parceiro que a casa entrega de graca e a conta fecharia errada no mes.
  if (
    input.merchantFeeCents === null ||
    !Number.isInteger(input.merchantFeeCents) ||
    input.merchantFeeCents < 0
  ) {
    gaps.add('MERCHANT_FEE');
  }
  for (const item of input.items) {
    if (
      item.unitPriceCents === null ||
      !Number.isInteger(item.unitPriceCents) ||
      item.unitPriceCents < 0
    ) {
      gaps.add('ITEM_PRICE');
      break;
    }
  }
  return EXTERNAL_ORDER_GAPS.filter((gap) => gaps.has(gap));
}

/**
 * Dominio -> entrada do builder do adapter.
 *
 * So roda depois de `collectExternalOrderGaps` devolver lista vazia: as
 * assercoes nao-nulas abaixo sao o reflexo disso, e nao otimismo. Chamar esta
 * funcao com lacunas e um erro de programacao, nao um estado do mundo.
 */
export function buildExternalOrderInput(
  delivery: DeliveryForExternalOrder,
  row: { quoteId?: string | null },
  requirement: ExternalOrderRequirement,
): ShippingExternalOrderInput {
  const phone = normalizeBrazilPhone(requirement.draft.phone)!;
  return {
    reference: { deliveryOrderId: delivery.id, code: delivery.code },
    quoteId: row.quoteId ?? '',
    customer: { name: delivery.customerName.trim(), phone },
    delivery: {
      address: {
        street: text(requirement.draft.street, 191)!,
        number: text(requirement.draft.number, 32)!,
        complement: text(requirement.draft.complement, 191),
        district: text(requirement.draft.district, 120),
        city: text(requirement.draft.city, 120)!,
        state: normalizeStateCode(requirement.draft.state)!,
        postalCode: normalizePostalCode(requirement.draft.postalCode)!,
        country: EXTERNAL_ORDER_COUNTRY,
        formatted: delivery.addressLine,
        latitude: delivery.latitude,
        longitude: delivery.longitude,
      },
    },
    items: requirement.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents!,
      totalCents: item.unitPriceCents! * item.quantity,
      externalCode: item.externalCode,
    })),
    merchantFeeCents: requirement.merchantFeeCents!,
    totalCents: delivery.totalCents,
  };
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Dinheiro em centavos INTEIROS. Negativo e ilegivel viram null, nunca 0. */
function safeCents(value: unknown): number | null {
  const parsed = finiteNumber(value);
  if (parsed === null) return null;
  const rounded = Math.round(parsed);
  return rounded >= 0 ? rounded : null;
}

function safeMinutes(value: unknown): number | null {
  const parsed = finiteNumber(value);
  if (parsed === null) return null;
  const rounded = Math.round(parsed);
  return rounded >= 0 ? rounded : null;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function shippingErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String(error.code).slice(0, 120);
    if (code) return code;
  }
  if (
    error &&
    typeof error === 'object' &&
    'response' in error &&
    (error as { response?: { code?: unknown } }).response?.code
  ) {
    return String(
      (error as { response: { code: unknown } }).response.code,
    ).slice(0, 120);
  }
  return 'CHANNEL_SHIPPING_PROVIDER_ERROR';
}

function requireBranch(user: JwtPayload): string {
  if (!user.branchId) {
    throw new BadRequestException('Usuario sem filial ativa.');
  }
  return user.branchId;
}

/**
 * Eventos REQUEST_DRIVER_* do polling aplicados ao pedido de entregador.
 *
 * Roda na MESMA transacao que persiste a pagina de eventos, antes do ack: o
 * parceiro nao reentrega evento confirmado, e perder um
 * REQUEST_DRIVER_SUCCESS deixaria a tela em REQUESTED para sempre.
 *
 * `updateMany` condicionado ao estado anterior + tenant literal: o evento
 * atrasado (SUCCESS chegando depois de um CANCELLED) nao ressuscita um pedido
 * que o operador ja encerrou.
 */
export async function applyChannelDriverRequestEvents(
  tx: Prisma.TransactionClient,
  connection: { id: string; tenantId: string; branchId: string },
  rawEvents: unknown,
  updatedSink?: string[],
): Promise<number> {
  if (!Array.isArray(rawEvents)) return 0;

  let applied = 0;
  for (const raw of rawEvents) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const event = raw as Record<string, unknown>;
    const fullCode =
      typeof event.fullCode === 'string' ? event.fullCode.trim() : '';
    if (
      fullCode !== 'REQUEST_DRIVER_SUCCESS' &&
      fullCode !== 'REQUEST_DRIVER_FAILED'
    ) {
      continue;
    }
    const externalOrderId =
      typeof event.orderId === 'string' ? event.orderId.trim() : '';
    if (!externalOrderId) continue;

    const succeeded = fullCode === 'REQUEST_DRIVER_SUCCESS';
    const result = await tx.channelDriverRequest.updateMany({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        externalOrderId,
        // So um pedido REQUESTED reage. CANCELLED/ASSIGNED nao regridem, e um
        // evento repetido (o polling reentrega ate o ack) nao conta de novo.
        status: 'REQUESTED',
      },
      data: succeeded
        ? { status: 'ASSIGNED', failureReason: null }
        : {
            status: 'FAILED',
            failureReason: failureReasonOf(event) ?? 'REQUEST_DRIVER_FAILED',
          },
    });
    if (result.count === 0) continue;
    applied += result.count;

    const rows = await tx.channelDriverRequest.findMany({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        externalOrderId,
      },
      select: { deliveryOrderId: true },
    });
    for (const row of rows) {
      if (row.deliveryOrderId) updatedSink?.push(row.deliveryOrderId);
    }
  }
  return applied;
}

/**
 * Motivo LEGIVEL do REQUEST_DRIVER_FAILED. "Falhou" sem motivo vira chamado de
 * suporte sem resposta e entrega parada na loja.
 */
function failureReasonOf(event: Record<string, unknown>): string | null {
  const metadata =
    event.metadata &&
    typeof event.metadata === 'object' &&
    !Array.isArray(event.metadata)
      ? (event.metadata as Record<string, unknown>)
      : {};
  return (
    text(metadata.reason, 255) ??
    text(metadata.description, 255) ??
    text(metadata.message, 255) ??
    text(event.reason, 255)
  );
}
