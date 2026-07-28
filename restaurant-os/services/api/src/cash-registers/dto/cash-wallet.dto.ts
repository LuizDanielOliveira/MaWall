import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

/** Manda pagamentos sem destino para a carteira. O motivo é obrigatório. */
export class HoldInWalletDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  paymentIds!: string[];

  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason!: string;
}

/**
 * Varre a carteira para um caixa aberto. `entryIds` vazio/ausente significa
 * "leve tudo" — que é o gesto normal ao abrir o caixa do dia seguinte.
 */
export class SettleWalletDto {
  @IsUUID()
  cashRegisterId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  entryIds?: string[];
}

/** Retira da carteira por fora do caixa (cofre, depósito). Exige motivo. */
export class WithdrawWalletDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  entryIds!: string[];

  @IsString()
  @MinLength(3)
  @MaxLength(200)
  note!: string;
}
