import { PublicOrderPaymentIntent } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * COMO O CLIENTE VAI PAGAR o pedido feito no painel (balcao, retirada,
 * entrega). Intencao, nao pagamento: nada entra no caixa por causa dela.
 *
 * O DTO aceita o enum inteiro para a mensagem de recusa ser a do servico
 * (`resolvePanelPaymentIntent`): pagamento online nao se escolhe no painel.
 * O troco nao vem daqui; o servidor calcula sobre o total do pedido.
 */
export class PanelPaymentIntentDto {
  @IsEnum(PublicOrderPaymentIntent)
  paymentIntent!: PublicOrderPaymentIntent;

  /** Dinheiro: com quanto o cliente vai pagar. Ausente ou nulo = leva contado. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  cashTenderedCents?: number | null;
}
