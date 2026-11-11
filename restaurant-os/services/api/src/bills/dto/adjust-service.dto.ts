import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ADJUSTMENT_NOTE_MAX,
  ADJUSTMENT_REASONS,
} from '../../orders/order-adjustments';

/**
 * O SERVICO DESTA CONTA (10/11/2026): 0 a 20 %, ou `null` para voltar ao da
 * casa. Tirar (0) e do caixa, com motivo; outro percentual e do gerente.
 */
export class AdjustServiceDto {
  @ValidateIf((dto: AdjustServiceDto) => dto.servicePercent !== null)
  @IsInt()
  @Min(0)
  @Max(20)
  servicePercent!: number | null;

  @IsOptional()
  @IsIn(ADJUSTMENT_REASONS)
  reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(ADJUSTMENT_NOTE_MAX)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  approvalToken?: string;
}
