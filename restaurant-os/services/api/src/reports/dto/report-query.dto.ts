import { IsDateString, IsOptional, Matches } from 'class-validator';

export class ReportQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

/**
 * So o que nasce do pedido responde por marca: canais, produtos e categorias.
 * Conta, pagamento, caixa e estoque sao da operacao inteira, e por isso a rota
 * deles recusa este campo em vez de devolver um numero pela metade.
 */
export class BrandReportQueryDto extends ReportQueryDto {
  /** `none` e a loja principal: os pedidos sem marca. */
  @IsOptional()
  @Matches(
    /^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
  )
  brandId?: string;
}
