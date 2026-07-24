import { IsString, MaxLength } from 'class-validator';

/**
 * Observação livre do operador sobre o alerta. String vazia limpa a nota.
 */
export class NoteAlertDto {
  @IsString()
  @MaxLength(500)
  note!: string;
}
