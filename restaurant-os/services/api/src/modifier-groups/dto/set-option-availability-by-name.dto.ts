import { IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * "ESGOTAR EM TODO LUGAR" (Loja publica 2.0, 17/11/2026): o NOME da opcao
 * ("Calabresa"), o estado novo, e o grupo de onde o gesto partiu.
 *
 * O grupo nao limita a troca a ele: serve para saber de QUAL cardapio o gesto
 * fala quando a filial tem marca separada (cardapio proprio, com copias dos
 * grupos). Esgotar a calabresa na Dom Vitorio nao pode esgotar a calabresa da
 * outra loja, que tem os proprios insumos.
 */
export class SetOptionAvailabilityByNameDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsBoolean()
  isActive!: boolean;

  @IsString()
  @MinLength(1)
  @MaxLength(191)
  groupId!: string;
}
