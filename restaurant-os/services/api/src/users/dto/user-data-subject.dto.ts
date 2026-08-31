import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * O corpo da ANONIMIZACAO de um funcionario (LGPD art. 18, VI).
 *
 * Duas exigencias, copiadas de `EraseCustomerDto` de proposito: um pedido de
 * titular sobre uma pessoa que trabalha aqui nao pode custar menos cerimonia do
 * que o mesmo pedido sobre um cliente.
 *
 * `confirmation` e o NOME EXATO do titular, digitado. Um id na URL nao prova
 * intencao: a lista de usuarios e clicavel, e uma linha selecionada por engano
 * mais um botao sao dois toques — aqui com um agravante que o cliente nao tem,
 * porque o alvo pode ser a pessoa que abre a loja de manha.
 *
 * `reason` existe porque a anonimizacao e IRREVERSIVEL e a trilha que sobra e a
 * unica resposta possivel a "por que o fulano sumiu da lista?" seis meses
 * depois. A trilha guarda que houve anonimizacao, quem pediu e por que; o que
 * ela nao pode guardar e o dado anonimizado.
 */
export class AnonymizeUserDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  confirmation!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

/**
 * O corpo da CORRECAO que o proprio titular faz (art. 18, III).
 *
 * SO `name`, e a ausencia de `email` aqui e a regra, nao um esquecimento: o
 * e-mail e o identificador de login, unico globalmente, e troca-lo invalida
 * sessao e revoga link de conta. Auto-servico sobre ele seria uma primitiva de
 * tomada de conta, e nao um direito de correcao. A correcao de e-mail continua
 * em `PATCH /users/:id`, com `user.manage` e `StepUpGuard`.
 *
 * O `MinLength(2)` repete o de `UpdateUserDto`: duas portas para o mesmo campo
 * nao podem aceitar coisas diferentes.
 */
export class CorrectOwnPersonalDataDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;
}
