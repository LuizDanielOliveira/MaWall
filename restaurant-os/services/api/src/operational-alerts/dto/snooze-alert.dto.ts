import { IsISO8601, IsOptional } from 'class-validator';

/**
 * Adia o alerta até o instante ISO-8601 informado. `until` nulo (ou ausente)
 * retoma o alerta imediatamente. O instante precisa estar no futuro — essa
 * regra de negócio é validada no service.
 */
export class SnoozeAlertDto {
  @IsOptional()
  @IsISO8601()
  until?: string | null;
}
