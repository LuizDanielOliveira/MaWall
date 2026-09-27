import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  COURIER_DECLARED_PAYMENT_METHODS,
  type CourierDeclaredPaymentMethod,
} from './courier-run';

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
 */
export class CourierDeliveredDeclarationDto {
  @IsOptional()
  @IsIn(COURIER_DECLARED_PAYMENT_METHODS)
  paymentMethod?: CourierDeclaredPaymentMethod;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  tenderedCents?: number;
}
