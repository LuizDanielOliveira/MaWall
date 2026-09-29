import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDefined,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  COURIER_DECLARED_PAYMENT_METHODS,
  type CourierDeclaredPaymentMethod,
} from './courier-run';
import {
  DOOR_DECLARATION_MAX_REVISIONS,
  DOOR_PAYMENT_MAX_PARTS,
  DOOR_PAYMENT_OUTCOMES,
  DOOR_PAYMENT_REASON_CODES,
  DOOR_PAYMENT_STATES,
  type DoorPaymentOutcome,
  type DoorPaymentReasonCode,
  type DoorPaymentState,
} from './door-payment';
import {
  COURIER_INCIDENT_KINDS,
  COURIER_INTENT_ID_PATTERN as INCIDENT_INTENT_ID_PATTERN,
  DELIVERY_INCIDENT_NOTE_MAX_LENGTH,
  DELIVERY_INCIDENT_REQUESTED_ACTIONS,
  ORDER_PROBLEM_REASON_CODES,
  type CourierIncidentKind,
  type DeliveryIncidentRequestedAction,
} from './delivery-incident';

/**
 * O teto da tentativa que um comando pode dizer. `DeliveryOrder.attemptNo` e
 * `Int` e so o despacho o soma; mil saidas da mesma entrega ja seriam defeito,
 * e o teto so existe para um numero absurdo nao chegar ao `where`.
 */
export const COURIER_COMMAND_MAX_ATTEMPT = 1_000_000;

/**
 * A TENTATIVA QUE O TOQUE QUIS ATINGIR (Entregas V3 3.3) — o envelope v2.
 *
 * O portal novo manda a corrida (`DeliveryRun.id`) e o numero da tentativa
 * (`DeliveryOrder.attemptNo`) que a tela mostrava no gesto. O servico recusa
 * com 409 `COURIER_STOP_ATTEMPT_STALE` quando a entrega ja esta noutra
 * tentativa ou corrida, mesmo com o token valido (V3-RUN03).
 *
 * OS DOIS SAO OPCIONAIS, e isso e a convivencia de versoes: o portal antigo
 * manda o "Cheguei" e o "Voltei" sem corpo e o "Entreguei" so com a
 * declaracao. Sem a tentativa, a primeira saida (`attemptNo` 0 ou 1) continua
 * valendo; uma saida seguinte e recusada com `COURIER_CLIENT_OUTDATED` — um
 * comando que nao distingue tentativa nao pode atingir uma tentativa nova.
 */
export class CourierCommandIdentityDto {
  @IsOptional()
  @IsUUID()
  runId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(COURIER_COMMAND_MAX_ATTEMPT)
  attempt?: number;
}

/**
 * A INTENCAO DO GESTO no envelope v2 (Entregas V3 4.3): os 128 bits que o
 * portal sorteia por toque. E o ULTIMO pedaco da chave de idempotencia
 * (`courier.v2.<tipo>.<corrida>.<entrega>.<tentativa>.<intencao>`), e o
 * controller recusa a divergencia — uma intencao nunca viaja com a chave de
 * outra.
 */
export const COURIER_INTENT_ID_PATTERN = /^[A-Za-z0-9_:-]{8,64}$/;

/**
 * UMA PARTE DO PAGAMENTO DA PORTA (PAY09, camada 1). A forma vem da MESMA
 * lista de `COURIER_DECLARED_PAYMENT_METHODS`: `PIX_ONLINE`, `CARD_ONLINE`,
 * cortesia, pendente e maquininha da casa nao entram — 400 de validacao, e
 * nao existe enum permissivo. A politica da loja (camada 2) e do servico.
 */
export class CourierDoorPaymentPartDto {
  @IsIn(COURIER_DECLARED_PAYMENT_METHODS)
  method!: CourierDeclaredPaymentMethod;

  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  amountCents!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  tenderedCents?: number;
}

/**
 * O QUE ACONTECEU COM O PAGAMENTO NA PORTA (§1.4): recebeu (1 a 4 partes),
 * recebeu uma parte, nao recebeu, ou nao sabe a forma. O motivo e um chip, e
 * opcional. A regra cruzada (soma, dinheiro uma vez, nota so em dinheiro,
 * politica) e de `validateDoorPayment`, no servico, sob a trava. Sem nota
 * livre aqui: ela chega com a ocorrencia (4.5), com prazo proprio.
 */
export class CourierDoorPaymentDto {
  @IsIn(DOOR_PAYMENT_OUTCOMES)
  outcome!: DoorPaymentOutcome;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(DOOR_PAYMENT_MAX_PARTS)
  @ValidateNested({ each: true })
  @Type(() => CourierDoorPaymentPartDto)
  parts?: CourierDoorPaymentPartDto[];

  @IsOptional()
  @IsIn(DOOR_PAYMENT_REASON_CODES)
  reasonCode?: DoorPaymentReasonCode;
}

/**
 * A BASE QUE O MOTOBOY VIU no gesto (PAY06/PAY10): o que faltava receber, o
 * estado da porta e a revisao da declaracao. O servidor recusa com 409 quando
 * ela nao e mais a verdade sob a trava. Os tres campos sao OBRIGATORIOS e
 * anulaveis: nulo e um valor visto ("nada a receber", "sem declaracao").
 */
export class CourierPaymentBasisDto {
  @ValidateIf((basis: CourierPaymentBasisDto) => basis.dueCents !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  dueCents!: number | null;

  @IsIn(DOOR_PAYMENT_STATES)
  state!: DoorPaymentState;

  @ValidateIf(
    (basis: CourierPaymentBasisDto) => basis.declarationRevision !== null,
  )
  @IsInt()
  @Min(1)
  @Max(DOOR_DECLARATION_MAX_REVISIONS)
  declarationRevision!: number | null;
}

/**
 * A CORRECAO DA DECLARACAO (`POST .../stops/:deliveryId/payment`, D2): o
 * mesmo envelope, com a intencao, a base (a revisao entra no CAS) e o
 * pagamento OBRIGATORIOS.
 */
export class CourierDoorPaymentCorrectionDto extends CourierCommandIdentityDto {
  @IsString()
  @Matches(COURIER_INTENT_ID_PATTERN)
  intentId!: string;

  // `@ValidateNested` sozinho deixa a chave AUSENTE passar: `@IsDefined`
  // e o que faz o envelope inteiro ser obrigatorio.
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => CourierPaymentBasisDto)
  paymentBasis!: CourierPaymentBasisDto;

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => CourierDoorPaymentDto)
  payment!: CourierDoorPaymentDto;
}

/**
 * O HISTORICO DE CORRIDAS DO PORTAL (Entregas V3 6.6): so o cursor assinado.
 * O entregador e a janela sao do servidor — nenhum filtro vem do celular.
 */
export class CourierRunsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  cursor?: string;
}

/** O corpo opcional do "Cheguei": so a tentativa, quando o portal a sabe. */
export class CourierArrivedDto extends CourierCommandIdentityDto {}

/**
 * O CODIGO DA PORTA, como o motoboy digita — e, desde Entregas V3 3.3, a
 * tentativa. O codigo continua fora do fingerprint do kernel (ver o
 * controller); a tentativa entra. Morava em `delivery.dto.ts`; so o portal o
 * usa.
 *
 * `MaxLength(16)` e nao `Matches(/^\d{6}$/)`: quem normaliza e o servidor
 * (`normalizarCodigoDigitado` tira espaco, hifen e ponto — o motoboy digita de
 * luva, no sol), e quem confere e `codigoConfere`, em tempo constante. Uma
 * regra de formato AQUI recusaria "482 915" com 400 antes de qualquer
 * conferencia, e o motoboy leria "requisicao invalida" onde digitou o codigo
 * certo. O teto existe so para um corpo gigante nao chegar ao comparador.
 */
export class CourierDeliveryCodeDto extends CourierCommandIdentityDto {
  @IsString()
  @MaxLength(16)
  code!: string;
}

/**
 * O CORPO OPCIONAL DO "VOLTEI": so a corrida. Com ela o relato e o bloqueio de
 * parada pendente ficam dentro DESTA corrida; sem ela, como sempre, todas as
 * paradas do entregador ainda sem volta confirmada.
 */
export class CourierReturnDto {
  @IsOptional()
  @IsUUID()
  runId?: string;
}

/**
 * "TIVE UM PROBLEMA" (Entregas V3 4.5). A intencao e a do gesto (o ultimo
 * pedaco da chave `courier.v2.incident.<corrida>.<parada>.<tentativa>.
 * <intencao>`, sem ponto); o tipo e dos do motoboy; o motivo e opcional (o
 * servico confere se e do tipo); a nota tem teto de 140 e so vai para a
 * linha e o fio (D10); `requestedAction` e pedido, nunca efeito.
 */
export class CourierIncidentDto extends CourierCommandIdentityDto {
  @IsString()
  @Matches(INCIDENT_INTENT_ID_PATTERN)
  intentId!: string;

  @IsIn(COURIER_INCIDENT_KINDS)
  kind!: CourierIncidentKind;

  @IsOptional()
  @IsIn([...ORDER_PROBLEM_REASON_CODES, ...DOOR_PAYMENT_REASON_CODES])
  reasonCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(DELIVERY_INCIDENT_NOTE_MAX_LENGTH)
  note?: string;

  @IsOptional()
  @IsIn(DELIVERY_INCIDENT_REQUESTED_ACTIONS)
  requestedAction?: DeliveryIncidentRequestedAction;
}

/**
 * "ENTENDI" (Entregas V3 4.5, INC04): a intencao do gesto e o numero da
 * instrucao que a tela mostrava — ele entra no CAS.
 */
export class CourierIncidentAckDto {
  @IsString()
  @Matches(INCIDENT_INTENT_ID_PATTERN)
  intentId!: string;

  @IsInt()
  @Min(1)
  @Max(COURIER_COMMAND_MAX_ATTEMPT)
  instructionSeq!: number;
}

/**
 * O RECEBIDO E A CIENCIA DO PLANO (Entregas V3 5.7): a corrida e a revisao que
 * a tela MOSTROU. Outra corrida ou outra revisao em vigor: 409
 * `COURIER_PLAN_STALE`, e a tela rele a vista.
 */
export class CourierPlanStampDto {
  @IsUUID()
  runId!: string;

  @IsInt()
  @Min(2)
  revision!: number;
}

/**
 * O CORPO OPCIONAL DO "ENTREGUEI" (26/09/2026): o que o motoboy declara na
 * porta sobre como o cliente pagou.
 *
 * TUDO OPCIONAL, e isso e a decisao inteira: o toque continua valendo sem
 * corpo nenhum (o portal antigo manda `POST` vazio e a maioria das paradas
 * nao pede declaracao). A declaracao e uma ajuda ao recolhimento, nunca um
 * portao — uma parada em que o motoboy nao sabe dizer como o cliente pagou
 * ainda foi entregue, e o recolhimento resolve a excecao.
 *
 * `paymentMethod` vem da MESMA lista que o servico grava
 * (`COURIER_DECLARED_PAYMENT_METHODS`): sao os cinco valores de
 * `PaymentMethod` que existem numa porta. `tenderedCents` e a nota que o
 * cliente estendeu, em centavos, com o mesmo teto de toda entrada de dinheiro
 * da API. A regra "nota so em dinheiro" fica no servico, com os outros
 * cruzamentos (pre-pago, cortesia): aqui so a forma de cada campo.
 *
 * O ValidationPipe global roda com `forbidNonWhitelisted`: um campo a mais no
 * corpo e 400, e `tenderedCents: "100"` (texto) tambem — a tela manda numero.
 *
 * Desde Entregas V3 3.3 o mesmo corpo leva tambem a tentativa
 * (`CourierCommandIdentityDto`), opcional como o resto.
 */
export class CourierDeliveredDeclarationDto extends CourierCommandIdentityDto {
  @IsOptional()
  @IsIn(COURIER_DECLARED_PAYMENT_METHODS)
  paymentMethod?: CourierDeclaredPaymentMethod;

  /*
   * O ENVELOPE V2 DO PAGAMENTO (Entregas V3 4.3): a intencao, a base que o
   * motoboy viu e o pagamento da porta. Opcionais — o portal antigo manda os
   * dois campos legados acima. Os dois formatos juntos sao recusados pelo
   * controller (`COURIER_DECLARATION_AMBIGUOUS`).
   */
  @IsOptional()
  @IsString()
  @Matches(COURIER_INTENT_ID_PATTERN)
  intentId?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CourierPaymentBasisDto)
  paymentBasis?: CourierPaymentBasisDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CourierDoorPaymentDto)
  payment?: CourierDoorPaymentDto;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  tenderedCents?: number;
}
