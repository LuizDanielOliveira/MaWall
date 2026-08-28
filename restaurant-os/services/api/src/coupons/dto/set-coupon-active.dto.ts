import { IsBoolean } from 'class-validator';

/**
 * Pausar e reativar pelo MESMO endpoint, como o `PUT pause` da loja publica.
 *
 * Duas rotas para os dois sentidos abririam a chance de a tela chamar uma e nao
 * a outra, e "promocao que so liga" e o unico estado que este botao nao pode
 * produzir — ele existe justamente para o dia em que o cupom esta saindo caro
 * demais.
 *
 * `@IsBoolean()` sozinho, sem `@IsOptional()` nem `@ValidateIf`: ao contrario
 * do resto da familia, aqui ausente NAO e "nao mexe". O campo e a unica
 * informacao do corpo, e um corpo vazio que respondesse 200 sem mudar nada
 * deixaria o dono achando que pausou.
 */
export class SetCouponActiveDto {
  @IsBoolean()
  active!: boolean;
}
