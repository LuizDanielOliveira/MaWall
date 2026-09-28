import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  COURIER_DECLARED_PAYMENT_METHODS,
  type CourierDeclaredPaymentMethod,
} from './courier-run';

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

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  tenderedCents?: number;
}
