import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class CloseBillDto {
  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;

  /**
   * "Fechar sem receber": a conta de uma entrega CANCELADA, sem pagamento
   * nenhum, sai das pendentes como cancelada (o mesmo CAS sobre
   * `paidCents: 0` que o cancelamento do pedido usa). Com dinheiro na conta,
   * recusa: dinheiro que entrou e estorno no caixa.
   */
  @IsOptional()
  @IsBoolean()
  voidCancelledDelivery?: boolean;
}
