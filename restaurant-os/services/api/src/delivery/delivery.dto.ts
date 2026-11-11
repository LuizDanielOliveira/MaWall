import { Transform, Type } from 'class-transformer';
import { DirectOrderModifierDto } from '../orders/dto/create-direct-order.dto';
import {
  ITEM_NOTE_MAX_LENGTH,
  trimmedOrAbsent,
} from '../orders/dto/optional-text';
import { PanelPaymentIntentDto } from '../orders/dto/panel-payment-intent.dto';
import { PanelOrderAdjustmentsDto } from '../orders/dto/order-adjustments.dto';
import {
  ADJUSTMENT_NOTE_MAX,
  ADJUSTMENT_REASONS,
  DELIVERY_FEE_OVERRIDE_MAX_CENTS,
} from '../orders/order-adjustments';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Matches,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { CourierStatus, PaymentMethod } from '@prisma/client';
import {
  MAX_MONEY_INPUT_CENTS,
  MAX_PUBLIC_ORDER_CENTS,
} from '@restaurant-os/money-core';
import { DELIVERY_NOTE_MAX_LENGTH } from './delivery-fulfillment-note';
import { COLLECT_RESOLUTION_OUTCOMES } from './delivery-run-collect-plan';
import {
  DELIVERY_INCIDENT_INSTRUCTION_MAX_LENGTH,
  DELIVERY_INCIDENT_INSTRUCTION_MIN_LENGTH,
  DELIVERY_INCIDENT_NOTE_MAX_LENGTH,
  INCIDENT_EVIDENCE_TYPES,
  INCIDENT_RESOLVE_ACTIONS,
  INCIDENT_ROUTE_TARGETS,
} from './delivery-incident';
import { MAP_GEOMETRY_REFS_PATTERN } from './map-geometry-ref';

/** Query strings are validated explicitly: "false" must not become true. */
export class DeliveryMapSnapshotQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  includeReturned?: 'true' | 'false';

  /**
   * O MODO POR REFERENCIA (V2-P23): `ref` troca as coordenadas de cada perna
   * gravada pela referencia do conteudo (`map-geometry-ref.ts`). Ausente, a
   * resposta e a de sempre — o cliente antigo nao muda nada.
   */
  @IsOptional()
  @IsIn(['ref'])
  geometry?: 'ref';
}

/**
 * As referencias de `GET /delivery/map-geometry`: ate 100, em hex minusculo,
 * separadas por virgula. O formato fechado deixa de fora qualquer outra coisa
 * antes de a leitura tocar o banco.
 */
export class DeliveryMapGeometryQueryDto {
  @IsString()
  @Matches(MAP_GEOMETRY_REFS_PATTERN)
  refs!: string;
}

export class DeliveryAddressDto {
  @IsString()
  @MinLength(4)
  @MaxLength(300)
  address!: string;

  /**
   * Coordenada JÁ RESOLVIDA pelo operador (candidato escolhido na lista ou pino
   * arrastado no mapa). Quando vem, o servidor NÃO re-geocodifica: cotar de novo
   * um texto que já virou ponto reabre a porta para a máquina discordar do que o
   * humano viu na tela — e a taxa sairia diferente do que foi combinado com o
   * cliente no telefone. Ausente, o comportamento é o de antes.
   */
  // Sem limite de casas decimais: o pino do mapa devolve o float inteiro do
  // motor (13+ casas), e recusar isso derrubava a cotação do ponto marcado à
  // mão — justamente a saída que existe para quando o geocoder erra a porta.
  // Precisão de armazenamento é responsabilidade de quem grava, não do DTO.
  @ValidateIf((dto: DeliveryAddressDto) => dto.lat != null || dto.lng != null)
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ValidateIf((dto: DeliveryAddressDto) => dto.lat != null || dto.lng != null)
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;
}

/**
 * O CORPO DO ENSAIO DE ROTA — e por que ele e uma SUBCLASSE, nao um campo a
 * mais na de cima.
 *
 * `DeliveryAddressDto` e o corpo de DUAS rotas: `POST /delivery/quote` e
 * `POST /delivery/location` (o endereco da propria loja). O pipe global roda
 * com `whitelist: true, forbidNonWhitelisted: true` — o que a classe declara e
 * exatamente o que passa, e o que ela nao declara e RECUSADO. Acrescentar
 * `courierId` na classe compartilhada faria `/delivery/location` passar a
 * aceitar, em silencio, um campo que ele nao usa e nunca vai ler. Um campo
 * aceito e um campo que alguem um dia acredita que faz alguma coisa.
 *
 * Herdar custa uma linha e mantem a recusa de pe do outro lado.
 */
export class DeliveryQuoteDto extends DeliveryAddressDto {
  /**
   * De quem seria a corrida, no ensaio. Opcional: sem entregador escolhido a
   * cotacao continua respondendo distancia, tempo e taxa, e o repasse sai
   * `null` — o ensaio nao precisa de dono para dizer quanto custa a viagem.
   */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  courierId?: string;
}

export class AddressSearchDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  query!: string;
}

export class DeliveryItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  productId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  qty!: number;

  /**
   * COMPLEMENTOS DA LINHA (achado da simulacao das 3 marcas, 05/11/2026).
   *
   * `DeliveryService.create` sempre vendeu por `DirectOrderService`, que
   * resolve complementos — mas a entrega nunca os declarou: produto com grupo
   * obrigatorio ("Ponto da carne") levava 400 em TODA entrega lancada pelo
   * painel, sem lugar nenhum na tela para escolher. A MESMA classe da venda
   * de balcao (`DirectOrderModifierDto`: id e quantidade 1..10, preco so do
   * banco) e o mesmo teto por linha, para os dois caminhos envelhecerem
   * juntos.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => DirectOrderModifierDto)
  modifiers?: DirectOrderModifierDto[];

  /**
   * OBSERVACAO DO ITEM, a mesma da venda de balcao (`DirectOrderItemDto.notes`):
   * mesmo teto e mesma normalizacao, para os dois caminhos envelhecerem
   * juntos. Vai para `OrderItem.notes` do pedido que a entrega cria.
   */
  @IsOptional()
  @Transform(trimmedOrAbsent)
  @IsString()
  @MaxLength(ITEM_NOTE_MAX_LENGTH)
  notes?: string;
}

export class CreateDeliveryDto extends PanelOrderAdjustmentsDto {
  /**
   * TAXA TROCADA NO PAINEL (10/11/2026): a taxa que o cliente paga no lugar da
   * cotacao, com motivo. Quem tem `order.delivery_fee.override` troca direto;
   * o resto traz o comprovante do gerente (`deliveryFeeApprovalToken`).
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(DELIVERY_FEE_OVERRIDE_MAX_CENTS)
  deliveryFeeOverrideCents?: number;

  @IsOptional()
  @IsIn(ADJUSTMENT_REASONS)
  deliveryFeeOverrideReason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(ADJUSTMENT_NOTE_MAX)
  deliveryFeeOverrideNote?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  deliveryFeeApprovalToken?: string;

  /** A entrega lancada de dentro de uma marca sai com ela. */
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  customerName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsString()
  @MinLength(4)
  @MaxLength(300)
  address!: string;

  /** Ver `DeliveryAddressDto.lat`: o ponto que o operador confirmou na tela. */
  // Sem limite de casas decimais: o pino do mapa devolve o float inteiro do
  // motor (13+ casas), e recusar isso derrubava a cotação do ponto marcado à
  // mão — justamente a saída que existe para quando o geocoder erra a porta.
  // Precisão de armazenamento é responsabilidade de quem grava, não do DTO.
  @ValidateIf((dto: DeliveryAddressDto) => dto.lat != null || dto.lng != null)
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ValidateIf((dto: DeliveryAddressDto) => dto.lat != null || dto.lng != null)
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  /**
   * "Entregar mesmo fora do raio", com o motivo registrado. O raio é uma regra
   * comercial, não uma lei da física: cliente fiel a 300 m além da faixa, dia
   * fraco, entregador já indo para aquele lado. Sem esta porta, a única saída
   * era mexer na configuração da filial inteira para atender UM pedido — o que
   * desliga a proteção para todos os outros.
   */
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  outOfRangeReason?: string;

  /**
   * OBSERVACAO LIVRE DA ENTREGA ("deixar na portaria", "troco ja separado").
   *
   * Ate 08/11/2026 nao havia onde escrever: `Order.fulfillmentNote` da entrega
   * do painel era ocupada pelo endereco, e o recado do telefone morria no
   * papel de rascunho do caixa. Ela entra na MESMA nota, depois do endereco e
   * do motivo de fora do raio (`deliveryFulfillmentNote`), para quem ja le essa
   * nota (comanda, KDS, cartao do pedido) continuar lendo o endereco primeiro.
   */
  @IsOptional()
  @Transform(trimmedOrAbsent)
  @IsString()
  @MaxLength(DELIVERY_NOTE_MAX_LENGTH)
  note?: string;

  /**
   * Como o cliente vai pagar na porta. Opcional no contrato (telas antigas
   * abertas ainda mandam sem); a tela de entrega exige a escolha.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => PanelPaymentIntentDto)
  payment?: PanelPaymentIntentDto;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DeliveryItemDto)
  items!: DeliveryItemDto[];
}

export class AssignDeliveryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  courierId!: string;
}

/** Trocar um entregador e uma decisao propria, nunca um segundo assign. */
export class ReassignDeliveryDto extends AssignDeliveryDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason!: string;
}

/**
 * TIRAR O ENTREGADOR PODE DIZER POR QUE (07/11/2026, Tela de Tudo).
 *
 * Trocar quem leva um pedido que JA SAIU e tirar + atribuir: o `reassign`, o
 * unico que guardava o motivo, so vale antes da saida. Sem este campo o
 * "problema na moto" que o operador escreveu morria no painel. Opcional: a
 * Central de Rotas continua tirando sem texto, e o corpo vazio segue valido.
 */
export class UnassignDeliveryDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason?: string;
}

export class DispatchDeliveryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2)
  routeIndex?: number;

  /**
   * O FUNDO DE TROCO que sai com o motoboy, em centavos (26/09/2026).
   *
   * Custodia, nao receita: o recolhimento espera esta quantia de volta na
   * especie, somada a receita em dinheiro das paradas. Opcional de proposito
   * — AUSENTE quer dizer "a loja nao registrou fundo", que e diferente de
   * zero: `DeliveryRun.changeFundCents` fica nulo e o resumo soma zero sem
   * afirmar que ninguem levou troco. Zero explicito e aceito e quer dizer o
   * que diz. O teto e o mesmo de qualquer valor digitado em dinheiro.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  changeFundCents?: number;

  /**
   * A PRESENCA DECLARADA (Entregas V3, 5.1, V2-C07). So conta quando a
   * corrida anterior do entregador ainda esta VOLTANDO: `true` registra nela
   * que a pessoa esta na loja (`returnSource = DISPATCH_ATTESTED`) e nada de
   * dinheiro. Ausente: com a anterior voltando, o despacho recusa com 409
   * `DELIVERY_COURIER_PRESENCE_REQUIRED`. Booleano estrito — "sim" em texto
   * nao declara presenca de ninguem.
   */
  @IsOptional()
  @IsBoolean()
  courierPresent?: boolean;

  /**
   * A COMPOSICAO QUE O OPERADOR VIU (Entregas V3 5.2, V2-U05): os ids das
   * paradas que o planejador mostrou saindo nesta corrida. Se a composicao
   * atual for outra (uma parada ficou pronta, deixou de ficar, entrou ou saiu
   * da fila), o despacho recusa com 409 `DELIVERY_DISPATCH_COMPOSITION_CHANGED`
   * e nao escreve nada. Ausente: sem conferencia, como sempre.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  expectedStopIds?: string[];
}

/**
 * "DESPACHAR ESTA CORRIDA" (Entregas V3 8.7, V3-AI07/AI08): o pedido do painel
 * para aplicar a sugestao da Sinapse. E exatamente o que a decisao aprovou —
 * o plano, o entregador e as paradas NA ORDEM do plano —, e o servidor recusa
 * com 409 `SINAPSE_PLAN_MISMATCH` qualquer diferenca. De uma a dez paradas,
 * sem repeticao (o limite de paradas da configuracao da filial). O fundo de
 * troco e o mesmo campo opcional do despacho manual: ausente nao e zero.
 */
export class SinapsePlanDispatchDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  planId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  courierId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(64, { each: true })
  stopIds!: string[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  changeFundCents?: number;
}

/**
 * As formas que a porta aceita. Exportado porque o modulo puro do recolhimento
 * (`delivery-run-collect.ts`) repete a lista como TIPO, e ha spec conferindo
 * que as duas nao envelhecem separadas.
 */
export const DELIVERY_PAYMENT_METHODS = [
  PaymentMethod.CASH,
  PaymentMethod.CREDIT_MACHINE,
  PaymentMethod.DEBIT_MACHINE,
  PaymentMethod.PIX_EXTERNAL,
  PaymentMethod.VOUCHER,
] as const;

/**
 * UMA das formas de pagamento da baixa. `tenderedCents` so faz sentido em
 * dinheiro: e o que o cliente colocou na mao do entregador, e a diferenca para
 * `amountCents` e o troco.
 */
export class DeliveryPaymentPartDto {
  @IsIn(DELIVERY_PAYMENT_METHODS)
  method!: (typeof DELIVERY_PAYMENT_METHODS)[number];

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  amountCents!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  tenderedCents?: number;
}

export class CompleteDeliveryDto {
  /**
   * O caminho antigo, mantido: um metodo so, cobrindo o saldo inteiro. Quem ja
   * chama assim continua chamando — trocar o contrato de uma rota de dinheiro
   * para acrescentar um caso quebraria todo cliente que ja funciona.
   */
  @IsOptional()
  @IsIn(DELIVERY_PAYMENT_METHODS)
  paymentMethod?: (typeof DELIVERY_PAYMENT_METHODS)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  tenderedCents?: number;

  /**
   * "Metade no PIX, metade em dinheiro" — o caso que nao tinha representacao.
   *
   * Quando vem, ela MANDA: o campo escalar acima e ignorado. O teto de 6
   * parcelas nao e estetico — cada parcela vira um `ExternalPaymentRecord` no
   * fechamento do caixa, e uma lista sem teto e um corpo de requisicao que
   * escreve o quanto quiser no razao financeiro.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => DeliveryPaymentPartDto)
  payments?: DeliveryPaymentPartDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  proofNote?: string;
}

/**
 * O motivo do cancelamento e OBRIGATORIO.
 *
 * Cancelar e decidir perder uma venda; sem motivo gravado, a Central mostra
 * corridas que sumiram e ninguem consegue dizer se foi desistencia do cliente,
 * endereco errado ou moto quebrada — que sao tres problemas diferentes, com
 * tres consertos diferentes.
 */
export class CancelDeliveryDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason!: string;

  /**
   * A OCORRENCIA que o operador estava tratando (Entregas V3 4.5): resolvida
   * com `CANCELLED` na MESMA transacao do cancelamento. Com a mercadoria na
   * rua, e ela que carrega a custodia (`WITH_COURIER`) ate o Recolher.
   */
  @IsOptional()
  @IsUUID()
  incidentId?: string;
}

/**
 * A LIBERACAO DE EMERGENCIA DO CODIGO DA PORTA — mesmo molde do cancelamento,
 * e isso e a decisao inteira.
 *
 * Liberar e assumir a entrega SEM a prova de que o motoboy chegou na porta
 * certa. Um ato desses precisa de dono, de hora e de POR QUE, e o motivo e o
 * unico dos tres que a maquina nao consegue preencher sozinha — entao ele e
 * obrigatorio aqui, com o mesmo piso de tres letras do cancelamento. Motivo em
 * branco nao e motivo: "" gravado na coluna nao explica nada a quem abrir a
 * trilha em dezembro procurando saber por que aquela entrega passou sem codigo.
 *
 * O CODIGO NAO ENTRA NESTE CORPO. Quem libera nao digita o codigo — ele nem
 * sabe qual e, e nao deveria: conferir e o caminho do motoboy pelo portal. Aqui
 * so se declara que a conferencia NAO vai acontecer.
 */
export class WaiveDeliveryCodeDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason!: string;
}

export class ConfirmCourierReturnDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  actualReturnMeters?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

/**
 * O QUE O OPERADOR DECIDIU sobre UMA parada cuja forma de pagamento o sistema
 * nao sabia (cartao sem dizer se foi credito ou debito, balcao sem forma
 * gravada) — ou quis corrigir (o motoboy declarou errado).
 *
 * `payments` MANDA quando vem, como em `CompleteDeliveryDto`; sem ele,
 * `paymentMethod` cobre o saldo inteiro e `tenderedCents` so faz sentido em
 * dinheiro. Nenhum dos tres e obrigatorio no DTO porque a resolucao de uma
 * parada pode ser so a confirmacao da forma; quem valida a combinacao contra o
 * saldo e a mesma `settlementParts` da baixa unitaria — uma regra de dinheiro,
 * uma implementacao.
 */
export class DeliveryRunResolutionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deliveryId!: string;

  @IsOptional()
  @IsIn(DELIVERY_PAYMENT_METHODS)
  paymentMethod?: (typeof DELIVERY_PAYMENT_METHODS)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  tenderedCents?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => DeliveryPaymentPartDto)
  payments?: DeliveryPaymentPartDto[];

  /**
   * O DESFECHO EXPLICITO (Entregas V3 4.5): `GOODS_RETURNED` = a comida
   * voltou com o motoboy (a parada com ocorrencia aberta vai para nova
   * tentativa); `NOT_RECEIVED` = nada recebido nesta porta. Ausente, vale o
   * encoding antigo: resolucao sem forma = nao recebido.
   */
  @IsOptional()
  @IsIn(COLLECT_RESOLUTION_OUTCOMES)
  outcome?: (typeof COLLECT_RESOLUTION_OUTCOMES)[number];
}

/**
 * RECOLHER A CORRIDA — o corpo do unico clique do caminho normal (26/09/2026).
 *
 * `summaryVersion` e `expectedCashCents` sao O QUE O OPERADOR VIU no botao:
 * o servidor recomputa o resumo sob trava e recusa com 409 se algum dos dois
 * mudou (um pagamento parcial na conta durante a viagem, uma declaracao do
 * motoboy que chegou depois). `summaryVersion` e o resumo ANTES das
 * resolucoes; `expectedCashCents` e o numero do botao DEPOIS delas — com
 * parada desconhecida, o esperado projetado pela tela, conferido contra o
 * plano com as mesmas `resolutions` (27/09/2026, Entregas V3 6.0).
 * `expectedCashCents` e `number | null`: o nulo junto das resolucoes e a
 * forma da tela anterior, aceita por uma versao so quando o resumo mostrado
 * era nulo, e contada (P10).
 *
 * `receivedCashCents` e o que ele CONTOU. Ausente vale como "o esperado, sem
 * diferenca"; presente e diferente do esperado exige `note`, e a diferenca e
 * REGISTRADA, nunca ajustada na receita para fechar.
 */
export class CollectDeliveryRunDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  summaryVersion!: string;

  // Sem `@Type(() => Number)` de proposito: o corpo e JSON e o numero ja chega
  // numero; e `null` e um VALOR aqui, que uma conversao poderia transformar
  // em zero — "nao sei quanto" e "zero" sao respostas opostas na gaveta.
  @ValidateIf((dto: CollectDeliveryRunDto) => dto.expectedCashCents !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  expectedCashCents!: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  receivedCashCents?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DeliveryRunResolutionDto)
  resolutions?: DeliveryRunResolutionDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

/**
 * A CORRECAO DA CONTAGEM DO RECIBO (Entregas V3 6.5, FIN03) —
 * `POST /delivery/runs/:runId/receipt/corrections`.
 *
 * So a contagem: o valor que devia ter sido contado, o motivo (obrigatorio,
 * como o da diferenca no Recolher; 3 a 300 caracteres, que e o que a CHECK da
 * revisao aceita) e a revisao que o operador viu (`baseReceiptId`, o recibo
 * atual da tela). A diferenca NAO vem do cliente: o servidor a mede contra o
 * esperado da revisao cabeca. Sem `@Type(() => Number)`, como no Recolher: o
 * corpo e JSON, e uma conversao silenciosa transformaria lixo em zero.
 */
export class CorrectRunCountDto {
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  countedCashCents!: number;

  // O comprimento sem os espacos das pontas (o que vai para a revisao) e
  // conferido de novo no servico: "   a" passa aqui e nao la.
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;

  @IsUUID()
  baseReceiptId!: string;
}

export class DeliveryZoneDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0.1)
  @Max(100)
  maxKm!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  feeCents!: number;
}

export class DeliveryConfigDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0.1)
  @Max(100)
  maxKm!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => DeliveryZoneDto)
  zones!: DeliveryZoneDto[];
}

const COURIER_VEHICLES = ['MOTO', 'BIKE', 'CAR'] as const;

/* Espelha `CourierPayModel` do schema. Escrito a mao e nao derivado do enum do
   Prisma porque `@IsIn` precisa de um array em tempo de execucao — e ha teste
   comparando os dois conjuntos, para a lista nao envelhecer em silencio. */
const COURIER_PAY_MODELS = [
  'UNSET',
  'FIXED_PER_DELIVERY',
  'PER_KM',
  'PER_ZONE',
  'PERCENT_OF_FEE',
] as const;

export class CreateCourierDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  // O iFood (logistica reversa, assignDriver) exige 9 a 13 digitos no
  // telefone do entregador e responde 400 para menos: um cadastro "123" vira
  // REJECTED em todo pedido que esse entregador assumir. Barrar aqui e
  // mais barato que explicar o erro depois. Formatacao livre; contam-se so
  // os digitos.
  @Matches(/^(?:\D*\d){9,13}\D*$/, {
    message: 'Telefone do entregador precisa ter entre 9 e 13 digitos.',
  })
  phone?: string;

  @IsOptional()
  @IsIn(COURIER_VEHICLES)
  vehicle?: (typeof COURIER_VEHICLES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(12)
  plate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  document?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;

  /*
   * A FOTO, POR LINK — E SO `https://`.
   *
   * A CSP do painel e `img-src 'self' data: blob: https:` (apps/web/
   * vite.config.ts). Um link `http://` nao e "meio permitido": ele e
   * BLOQUEADO pelo navegador e a foto some sem dizer por que, deixando o
   * dono achando que digitou errado. Recusar aqui, com a frase certa no
   * momento de salvar, e a unica forma honesta.
   *
   * `data:` tambem fica de fora: uma imagem embutida caberia na CSP, mas
   * encheria a coluna (e toda resposta que carrega entregador) com o arquivo
   * inteiro em base64 — era upload disfarcado, justamente o que o link
   * evita.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  /*
   * O `?` DO FIM NAO E DESCUIDO: string VAZIA e valida, e e a unica forma de
   * o dono APAGAR uma foto cujo link quebrou. `@IsOptional` do
   * class-validator so pula `null`/`undefined` — `''` cai na regra —, e o
   * formulario manda sempre o campo, inclusive em branco. Sem este ramo,
   * cadastrar um entregador SEM foto seria recusado, que e o caso mais
   * comum de todos.
   */
  @Matches(/^(?:https:\/\/\S+)?$/, {
    message:
      'O link da foto precisa comecar com https:// (um link http:// e bloqueado pelo navegador e a foto nao apareceria).',
  })
  photoUrl?: string;

  /*
   * COMO ESTA PESSOA GANHA.
   *
   * Os quatro valores sao opcionais porque cada modelo usa um; exigir os quatro
   * obrigaria a inventar numero para os tres que nao valem. Quem checa a
   * combinacao e o servico, com mensagem dizendo QUAL campo falta — validacao
   * que so diz "invalido" empurra o dono a adivinhar.
   */
  @IsOptional()
  @IsIn(COURIER_PAY_MODELS)
  payModel?: (typeof COURIER_PAY_MODELS)[number];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  payFixedCents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  payPerKmCents?: number;

  /** Pontos-base: 1250 = 12,5%. Inteiro porque dinheiro nao usa float. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  payPercentBps?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(100_000, { each: true })
  payZoneCents?: number[];

  /*
   * A CAPACIDADE DESTA PESSOA NA SINAPSE (Entregas V3 8.4): quanto ela leva
   * por corrida, em itens (aprox.: soma das quantidades) e em paradas.
   * `null` = herda o padrao da filial. As faixas sao as CHECKs do banco. Nada
   * aqui toca remuneracao.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  capacityUnits?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxStops?: number | null;
}

export class UpdateCourierDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  // O iFood (logistica reversa, assignDriver) exige 9 a 13 digitos no
  // telefone do entregador e responde 400 para menos: um cadastro "123" vira
  // REJECTED em todo pedido que esse entregador assumir. Barrar aqui e
  // mais barato que explicar o erro depois. Formatacao livre; contam-se so
  // os digitos.
  @Matches(/^(?:\D*\d){9,13}\D*$/, {
    message: 'Telefone do entregador precisa ter entre 9 e 13 digitos.',
  })
  phone?: string;

  @IsOptional()
  @IsIn(COURIER_VEHICLES)
  vehicle?: (typeof COURIER_VEHICLES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(12)
  plate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  document?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;

  /*
   * A FOTO, POR LINK — E SO `https://`.
   *
   * A CSP do painel e `img-src 'self' data: blob: https:` (apps/web/
   * vite.config.ts). Um link `http://` nao e "meio permitido": ele e
   * BLOQUEADO pelo navegador e a foto some sem dizer por que, deixando o
   * dono achando que digitou errado. Recusar aqui, com a frase certa no
   * momento de salvar, e a unica forma honesta.
   *
   * `data:` tambem fica de fora: uma imagem embutida caberia na CSP, mas
   * encheria a coluna (e toda resposta que carrega entregador) com o arquivo
   * inteiro em base64 — era upload disfarcado, justamente o que o link
   * evita.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  /*
   * O `?` DO FIM NAO E DESCUIDO: string VAZIA e valida, e e a unica forma de
   * o dono APAGAR uma foto cujo link quebrou. `@IsOptional` do
   * class-validator so pula `null`/`undefined` — `''` cai na regra —, e o
   * formulario manda sempre o campo, inclusive em branco. Sem este ramo,
   * cadastrar um entregador SEM foto seria recusado, que e o caso mais
   * comum de todos.
   */
  @Matches(/^(?:https:\/\/\S+)?$/, {
    message:
      'O link da foto precisa comecar com https:// (um link http:// e bloqueado pelo navegador e a foto nao apareceria).',
  })
  photoUrl?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /* Ver a nota em `CreateCourierDto`: a forma de pagamento e por pessoa, e
     pode ser trocada depois sem recadastrar ninguem. */
  @IsOptional()
  @IsIn(COURIER_PAY_MODELS)
  payModel?: (typeof COURIER_PAY_MODELS)[number];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  payFixedCents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  payPerKmCents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  payPercentBps?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(100_000, { each: true })
  payZoneCents?: number[];

  /*
   * A CAPACIDADE DESTA PESSOA NA SINAPSE (Entregas V3 8.4): quanto ela leva
   * por corrida, em itens (aprox.: soma das quantidades) e em paradas.
   * `null` = herda o padrao da filial. As faixas sao as CHECKs do banco. Nada
   * aqui toca remuneracao.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  capacityUnits?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxStops?: number | null;
}

export class UpdateCourierStatusDto {
  @IsIn(Object.values(CourierStatus))
  status!: CourierStatus;
}

/**
 * Por onde o operador vai mandar o link do entregador. `WA_ME` e o unico
 * caminho hoje (o painel abre o WhatsApp com a mensagem pronta); `CLOUD_API`
 * e a fase 2 e ainda nao tem escritor — aceita-lo aqui manteria o contrato
 * estavel quando a Meta entrar.
 */
export class IssueCourierLinkDto {
  @IsOptional()
  @IsIn(['WA_ME', 'CLOUD_API'])
  via?: 'WA_ME' | 'CLOUD_API';
}

/**
 * A posicao que o portal do entregador manda a cada 30 s. Sem limite de casas
 * decimais pelo mesmo motivo do pino do mapa: o navegador devolve o float
 * inteiro do GPS, e recusa-lo derrubaria o unico ponto real da tela.
 */
export class CourierPositionDto {
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracyMeters?: number;

  @IsOptional()
  @IsDateString()
  recordedAt?: string;
}

export class CourierTrackingDto {
  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @MaxLength(32)
  consentVersion!: string;
}

export class CourierSummaryQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  cashRegisterId?: string;
}

/** Os estados do filtro do historico de corridas. */
export const RUN_HISTORY_STATES = ['ALL', 'PENDING', 'CLOSED'] as const;
export type RunHistoryState = (typeof RUN_HISTORY_STATES)[number];

/** Uma data local da filial, sem hora: o dia inteiro no fuso dela. */
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * O HISTORICO DE CORRIDAS (Entregas V3 6.2): `GET /delivery/runs`.
 *
 * - `state`: `ALL` (recolhida ou fechada, o padrao), `PENDING` (recolhida e
 *   nao fechada, de qualquer dia) ou `CLOSED`.
 * - `from`/`to`: dias LOCAIS da filial (`YYYY-MM-DD`), lidos pela mesma regra
 *   do relatorio do entregador (`courierRangeBoundary`).
 * - `q`: ate 40 caracteres de codigo — o da parada (`#D-1042`) ou os seis do
 *   recibo ou da corrida. Nada de nome, telefone ou endereco: a busca nao e
 *   por pessoa, e a query string nao carrega dado pessoal.
 * - `cursor`/`limit`: keyset assinado (`OpaqueCursorCodec`), 1 a 100, 30 por
 *   padrao.
 */
export class RunHistoryQueryDto {
  @IsOptional()
  @IsIn(RUN_HISTORY_STATES)
  state?: RunHistoryState;

  @IsOptional()
  @IsUUID()
  courierId?: string;

  @IsOptional()
  @Matches(LOCAL_DAY)
  from?: string;

  @IsOptional()
  @Matches(LOCAL_DAY)
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^[#A-Za-z0-9 -]+$/)
  q?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4096)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/**
 * O MESMO historico na rota do CAIXA (`GET /delivery/finance/runs`,
 * `cash_register.view`), com o filtro por caixa: as corridas cujo recibo
 * registrou pagamento naquele caixa. Classe propria para a rota operacional
 * continuar RECUSANDO o campo (`forbidNonWhitelisted`).
 */
export class FinanceRunHistoryQueryDto extends RunHistoryQueryDto {
  @IsOptional()
  @IsUUID()
  cashRegisterId?: string;
}

// ---------------------------------------------------------------------------
// AS OCORRENCIAS DA ENTREGA (Entregas V3 4.5) — Central (JWT)
// ---------------------------------------------------------------------------

/** `GET /delivery/incidents`: ativas (padrao) ou recentes, por corrida/parada. */
export class DeliveryIncidentListQueryDto {
  @IsOptional()
  @IsIn(['active', 'recent'])
  scope?: 'active' | 'recent';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  runId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  deliveryId?: string;
}

/** A versao da ocorrencia que a tela mostrava (CAS). */
export class DeliveryIncidentVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  expectedVersion!: number;
}

/** `POST /delivery/incidents/:id/instruction` — texto de 3 a 280. */
export class DeliveryIncidentInstructionDto extends DeliveryIncidentVersionDto {
  @IsString()
  @MinLength(DELIVERY_INCIDENT_INSTRUCTION_MIN_LENGTH)
  @MaxLength(DELIVERY_INCIDENT_INSTRUCTION_MAX_LENGTH)
  text!: string;
}

/** A prova que fecha a ocorrencia encaminhada (§2.5): so tipo e id. */
export class DeliveryIncidentEvidenceDto {
  @IsIn(INCIDENT_EVIDENCE_TYPES)
  type!: (typeof INCIDENT_EVIDENCE_TYPES)[number];

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  id!: string;
}

/**
 * `POST /delivery/incidents/:id/resolve`. `routeTo` so com `ROUTE`; `evidence`
 * so com `CLOSE_WITH_EVIDENCE`. Nenhuma acao aqui move dinheiro ou estoque:
 * estorno e ajuste sao do dono, no endpoint do dono (§2.5).
 */
export class DeliveryIncidentResolveDto extends DeliveryIncidentVersionDto {
  @IsIn(INCIDENT_RESOLVE_ACTIONS)
  action!: (typeof INCIDENT_RESOLVE_ACTIONS)[number];

  @ValidateIf((dto: DeliveryIncidentResolveDto) => dto.action === 'ROUTE')
  @IsIn(INCIDENT_ROUTE_TARGETS)
  routeTo?: (typeof INCIDENT_ROUTE_TARGETS)[number];

  @ValidateIf(
    (dto: DeliveryIncidentResolveDto) => dto.action === 'CLOSE_WITH_EVIDENCE',
  )
  @ValidateNested()
  @Type(() => DeliveryIncidentEvidenceDto)
  evidence?: DeliveryIncidentEvidenceDto;

  @IsOptional()
  @IsString()
  @MaxLength(DELIVERY_INCIDENT_NOTE_MAX_LENGTH)
  note?: string;
}

/**
 * A CORRECAO DO DESTINO (`POST /delivery/:id/destination`, Entregas V3 4.6,
 * INC02). O endereco e o ponto que a loja confirmou no mapa, e a ocorrencia
 * que a correcao resolve — sem ela nao ha onde guardar o destino antigo (o fio
 * e o historico com retencao; a trilha redige endereco). A versao da ENTREGA
 * vai em `If-Match`, como na troca de entregador. Sem limite de casas
 * decimais pelo mesmo motivo do pino do mapa (`DeliveryAddressDto.lat`).
 */
export class DeliveryDestinationDto {
  @IsString()
  @MinLength(4)
  @MaxLength(300)
  address!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  neighborhood?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  incidentId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(DELIVERY_INCIDENT_NOTE_MAX_LENGTH)
  note?: string;
}

/**
 * A ORDEM PEDIDA NO REPLANEJAMENTO (Entregas V3 5.5): `KEEP` (a ordem relativa
 * de agora, D1) ou a lista das paradas abertas, uma vez cada. A lista e
 * conferida contra a corrida no servico (400 `DELIVERY_RUN_REPLAN_ORDER_INVALID`);
 * aqui so a forma.
 */
@ValidatorConstraint({ name: 'replanOrder', async: false })
export class IsReplanOrder implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === 'KEEP') return true;
    return (
      Array.isArray(value) &&
      value.length >= 1 &&
      value.length <= 50 &&
      value.every(
        (id) => typeof id === 'string' && id.length >= 1 && id.length <= 64,
      )
    );
  }

  defaultMessage(): string {
    return 'order deve ser "KEEP" ou a lista das paradas abertas (1 a 50 ids).';
  }
}

/** A previa do replanejamento (`POST /delivery/runs/:runId/replan/preview`). */
export class ReplanPreviewDto {
  /** A revisao do plano que a tela esta vendo; outra da 409. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  baseRevision!: number;

  @IsIn([
    'STOP_CANCELLED',
    'ADDRESS_CORRECTED',
    'FAILED_ATTEMPT',
    'GOODS_RETURN',
    'ORDER_DIFFERS',
    'OPERATOR',
  ])
  reason!:
    | 'STOP_CANCELLED'
    | 'ADDRESS_CORRECTED'
    | 'FAILED_ATTEMPT'
    | 'GOODS_RETURN'
    | 'ORDER_DIFFERS'
    | 'OPERATOR';

  @IsOptional()
  @Validate(IsReplanOrder)
  order?: 'KEEP' | string[];

  @IsOptional()
  @IsIn(['AUTO', 'LAST_FACT', 'GPS'])
  startPoint?: 'AUTO' | 'LAST_FACT' | 'GPS';
}

/** A aplicacao da previa (`POST /delivery/runs/:runId/replan/apply`). */
export class ReplanApplyDto {
  @IsUUID()
  previewId!: string;

  @Matches(/^[0-9a-f]{64}$/)
  basisHash!: string;
}
