import { PaymentMethod } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class RegisterPaymentDto {
  @ValidateIf((o: RegisterPaymentDto) =>
    [
      o.receiptDeclarationId,
      o.expectedDeclarationVersion,
      o.expectedRemainingCents,
    ].some((v) => v !== undefined),
  )
  @IsUUID()
  receiptDeclarationId?: string;

  @ValidateIf((o: RegisterPaymentDto) =>
    [
      o.receiptDeclarationId,
      o.expectedDeclarationVersion,
      o.expectedRemainingCents,
    ].some((v) => v !== undefined),
  )
  @IsInt()
  @Min(1)
  expectedDeclarationVersion?: number;

  @ValidateIf((o: RegisterPaymentDto) =>
    [
      o.receiptDeclarationId,
      o.expectedDeclarationVersion,
      o.expectedRemainingCents,
    ].some((v) => v !== undefined),
  )
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  expectedRemainingCents?: number;

  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  amountCents!: number;

  @IsOptional()
  @IsUUID()
  billSplitId?: string;

  @IsOptional()
  @IsString()
  note?: string;

  /**
   * "Não há caixa aberto, e mesmo assim eu quero receber — guarde na carteira
   * pelo motivo X."
   *
   * Só tem efeito quando não existe caixa aberto. Presente, o pagamento é
   * aceito e nasce com um destino explícito em vez de ser recusado (a exigência
   * ligada) ou ficar órfão (a exigência desligada). Ver `CashWalletService`.
   */
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  walletReason?: string;

  /**
   * "A entrega foi cancelada, mas o dinheiro dela entrou: registre mesmo
   * assim." Sem este sim explicito, a conta de entrega cancelada continua
   * recusando pagamento (DELIVERY_CANCELLED_PAYMENT_BLOCKED). A releitura da
   * entrega sob a trava continua igual; o registro fica auditado.
   */
  @IsOptional()
  @IsBoolean()
  acknowledgeCancelledDelivery?: boolean;
}
