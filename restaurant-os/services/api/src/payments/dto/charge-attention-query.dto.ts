import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  ATTENTION_KINDS,
  type AttentionKind,
} from '../payment-attention.query';

/**
 * O FILTRO DA LISTAGEM DE DINHEIRO PRESO.
 *
 * `page`/`limit` no formato das outras listagens da casa (`BillQueryDto`,
 * `IngredientQueryDto`): `Transform` porque query string chega como texto, e um
 * teto declarado porque esta consulta faz uma contagem por classe além da
 * página — sem teto, um `limit=100000` transformaria uma tela de conferência
 * numa varredura da tabela de cobranças.
 */
export class ChargeAttentionQueryDto {
  /**
   * Ausente vale AS QUATRO classes, e não "nenhuma". O operador que abre a tela
   * sem escolher filtro está perguntando "o que está preso?", e a resposta
   * honesta é tudo — um default vazio devolveria a boa notícia errada.
   */
  @IsOptional()
  @IsIn(ATTENTION_KINDS)
  kind?: AttentionKind;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 50;
}
