import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class OpenShiftDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  note?: string;
}

/**
 * Teto do motivo do fechamento forcado. Ele vai inteiro para a auditoria e
 * para a `note` do turno; nao e um campo de texto livre para relatorio.
 */
export const SHIFT_FORCE_REASON_MAX_LENGTH = 500;
/**
 * Piso do motivo. "ok", "x" e "-" nao explicam nada a quem ler a auditoria
 * amanha; o pedido e uma frase, e o menor pedaco de frase util tem 10
 * caracteres. Fail-closed: sem motivo utilizavel, o `force` nao acontece.
 */
export const SHIFT_FORCE_REASON_MIN_LENGTH = 10;

export class CloseShiftDto {
  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;

  /**
   * Obrigatorio quando `force` e verdadeiro (validado no servico, nao aqui: a
   * regra depende de OUTRO campo e a mensagem precisa carregar o `code` que a
   * tela usa). O texto vai para a auditoria de `shift.closed` e para a nota do
   * turno — fechar o dia por cima de mesa aberta e uma decisao com nome.
   */
  @IsOptional()
  @IsString()
  @MaxLength(SHIFT_FORCE_REASON_MAX_LENGTH)
  forceReason?: string;
}
