import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';

/**
 * Corpo de `POST /platform/users/:id/password`.
 *
 * As tres exigencias sao deliberadamente assimetricas em custo: a senha e o que
 * o operador quer digitar, a finalidade e o que a trilha do CLIENTE vai guardar,
 * e a confirmacao e o que impede que a conta trocada seja a de outra pessoa.
 * O servico revalida todas — o DTO recusa cedo, nao e a autoridade.
 */
export class SetPlatformPasswordDto {
  @IsString()
  @Length(8, 128)
  password!: string;

  /**
   * FINALIDADE, e nao rotulo. O piso de 12 caracteres existe para recusar
   * "ok", "teste" e "-": meses depois, a unica pergunta que a LGPD faz ao
   * operador sobre dado de terceiro e "por que", e uma palavra nao responde.
   */
  @IsString()
  @Length(12, 500)
  reason!: string;

  /**
   * CONFIRMACAO DERIVADA: precisa repetir o e-mail do usuario alvo, que a tela
   * mostra ao lado. Uma palavra fixa ("CONFIRMAR") provaria apenas que o
   * operador sabe digitar; o e-mail prova que ele esta olhando para a conta
   * certa — o unico erro que esta rota nao pode perdoar.
   */
  @IsEmail()
  @Length(3, 254)
  confirmation!: string;

  /**
   * "Exigir troca no primeiro acesso." AUSENTE E LIGADO, de proposito: o
   * caminho seguro e o default e o poder total continua a um clique. Com ela
   * ligada, a senha entregue e provisoria — abre o login, marca a sessao com
   * `mustChangePassword` e vence sozinha. Com ela desligada, o sistema deixa de
   * conseguir distinguir essa senha de uma que o proprio titular escolheu.
   */
  @IsOptional()
  @IsBoolean()
  requireChange?: boolean;
}
