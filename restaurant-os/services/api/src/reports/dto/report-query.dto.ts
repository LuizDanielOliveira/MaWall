import { IsDateString, IsOptional, IsUUID } from 'class-validator';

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
  @IsOptional()
  @IsUUID()
  brandId?: string;
}
