import { IsOptional, IsUUID } from 'class-validator';

/**
 * Atribui um responsável (userId) ao alerta ou o desatribui.
 * `assignedTo` nulo (ou ausente) limpa a atribuição.
 */
export class AssignAlertDto {
  @IsOptional()
  @IsUUID()
  assignedTo?: string | null;
}
