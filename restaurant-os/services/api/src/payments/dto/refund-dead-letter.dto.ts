import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import {
  REFUND_DEAD_LETTER_CLOSE_REASONS,
  type RefundDeadLetterCloseReason,
} from '../refund-intent.service';

/**
 * O CORPO DAS DUAS SAIDAS DE UM ESTORNO MORTO.
 *
 * `confirmation` e DERIVADA do id (`REDRIVE:REFUND:<id>` / `CLOSE:REFUND:<id>`)
 * pela mesma razao do redrive do outbox, um andar acima: um corpo generico
 * serviria para qualquer linha do sistema, e o dia em que a tela mandar o id
 * errado ninguem descobre — a acao aconteceria, no estorno de outra pessoa, com
 * resposta 200. Ela nao e senha e nao protege contra quem tem a permissao; ela
 * prova que quem chamou sabia QUAL linha estava mexendo.
 *
 * `reason` tem piso de 8 caracteres porque este campo e o que sobra para o
 * proximo humano. A central de ocorrencias ja tinha a licao pronta e ignorada:
 * as oito ocorrencias criticas de estorno de producao foram dispensadas com
 * justificativas do tipo "t" — o campo existia e nao cobrava nada.
 *
 * A validacao mora AQUI e TAMBEM no servico. Nao e duplicacao esquecida: o
 * `ValidationPipe` defende a rota HTTP, e o servico defende a regra — ele
 * tambem e chamado direto nas provas, e uma invariante de dinheiro que so vive
 * no pipe some no primeiro caminho que nao passa por ele.
 */
export class RedriveRefundDeadLetterDto {
  @IsString()
  @MaxLength(200)
  confirmation!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(200)
  reason!: string;
}

export class CloseRefundDeadLetterDto extends RedriveRefundDeadLetterDto {
  /**
   * O motivo ESTRUTURADO, alem do texto livre. O texto conta a historia; este
   * campo diz ao servidor qual desfecho gravar — e por isso e vocabulario
   * fechado, e nao string. Hoje ha um valor so, `SEM_CAPTURA`, que significa
   * "nao ha o que devolver porque o dinheiro nunca entrou".
   */
  @IsIn(REFUND_DEAD_LETTER_CLOSE_REASONS)
  closeReason!: RefundDeadLetterCloseReason;
}
