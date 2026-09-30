import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * O VOCABULARIO FECHADO das etiquetas — o mesmo do CHECK de `StoreOrderReview.tags`
 * no banco (`20260929130000_avaliacao_do_pedido`). Fechado por duas razoes:
 * a tela mostra chips, nao um campo livre; e o histograma da loja so faz
 * sentido se todo mundo escolhe entre as mesmas oito palavras.
 */
export const REVIEW_TAGS = [
  'SABOR',
  'TEMPERATURA',
  'EMBALAGEM',
  'RAPIDEZ',
  'PORCAO',
  'DEMOROU',
  'FRIO',
  'FALTOU_ITEM',
] as const;

export type ReviewTag = (typeof REVIEW_TAGS)[number];

export const REVIEW_COMMENT_MAX = 280;

export class CreatePublicReviewDto {
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REVIEW_TAGS.length)
  @IsIn(REVIEW_TAGS, { each: true })
  tags?: ReviewTag[];

  /**
   * Texto livre do cliente, ate 280 caracteres. E dado pessoal em potencial
   * ("o Joao foi otimo", um telefone, um portao) — passa por `sanitizeText` na
   * gravacao e e REDIGIDO aos 365 dias por `redactExpiredComments`.
   */
  @IsOptional()
  @IsString()
  @MaxLength(REVIEW_COMMENT_MAX)
  comment?: string;
}
