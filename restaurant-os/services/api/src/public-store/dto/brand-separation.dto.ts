import { IsBoolean, IsIn, IsOptional } from 'class-validator';

export class SeparateBrandDto {
  /** Cardapio proprio: categorias, produtos, complementos e fichas viram copias. */
  @IsOptional()
  @IsBoolean()
  menu?: boolean;

  /** Estoque proprio: exige cardapio proprio, agora ou de antes. */
  @IsOptional()
  @IsBoolean()
  stock?: boolean;

  /** O que a marca leva de cada insumo. Sem isto, comeca zerada e nada se move. */
  @IsOptional()
  @IsIn(['ZERO', 'HALF', 'ALL'])
  stockStart?: 'ZERO' | 'HALF' | 'ALL';
}
