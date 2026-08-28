import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * O filtro da lista de cupons.
 *
 * `status` cobre os quatro estados que o BANCO consegue comparar sozinho —
 * pausado e uma coluna, agendado e vencido sao datas contra o relogio. Nao ha
 * `EXHAUSTED` aqui pelo motivo escrito em `couponLifecycle`: teto atingido e
 * uma comparacao entre duas colunas, e um filtro que a lista mostra mas a
 * consulta nao encontra e uma tela que mente.
 */
export class CouponQueryDto {
  @IsOptional()
  @IsIn(['ALL', 'ACTIVE', 'PAUSED', 'SCHEDULED', 'EXPIRED'])
  status: 'ALL' | 'ACTIVE' | 'PAUSED' | 'SCHEDULED' | 'EXPIRED' = 'ALL';

  /** Busca pelo codigo. Normalizada no servico, como o codigo digitado pelo cliente. */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 50;
}
