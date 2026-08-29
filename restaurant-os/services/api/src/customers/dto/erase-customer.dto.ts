import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * O corpo do pedido de ELIMINACAO (LGPD art. 18, VI).
 *
 * Duas exigencias, e nenhuma das duas e burocracia.
 *
 * `confirmation` e o NOME EXATO do titular, digitado. Um `id` na URL nao prova
 * intencao: a lista de clientes e clicavel, e uma linha selecionada por engano
 * mais um botao de apagar sao dois toques. Digitar o nome obriga quem apaga a
 * olhar QUEM esta apagando — e e a unica confirmacao que nao pode ser
 * respondida no automatico.
 *
 * `reason` existe porque a eliminacao e IRREVERSIVEL e a trilha que sobra e a
 * unica resposta possivel a "por que este cliente sumiu?" seis meses depois. A
 * trilha guarda que houve eliminacao, quem pediu e por que; o que ela nao pode
 * guardar e o dado eliminado (ver audit-personal-data-redaction.ts).
 */
export class EraseCustomerDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  confirmation!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}
