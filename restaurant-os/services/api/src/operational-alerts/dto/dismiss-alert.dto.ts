import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Motivo opcional ao ignorar (dispensar) um alerta. Quando ausente, o service
 * grava um motivo padrão.
 */
export class DismissAlertDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
