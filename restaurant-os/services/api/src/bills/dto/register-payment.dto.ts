import { PaymentMethod } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class RegisterPaymentDto {
  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @IsInt()
  @Min(1)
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
}
