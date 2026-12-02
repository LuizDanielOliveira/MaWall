import { IsIn, IsOptional, Matches } from 'class-validator';

export const SALES_PACE_PERIODS = ['today', '7d', '30d'] as const;
export type SalesPacePeriod = (typeof SALES_PACE_PERIODS)[number];

/**
 * `GET /reports/sales-pace`. Sem `from`/`to` de proposito: a janela sai do
 * relogio da filial (hoje, ou hoje e os dias anteriores), porque a comparacao
 * "ate esta hora" so faz sentido quando o periodo termina AGORA. Periodo livre
 * continua sendo o `channels`.
 */
export class SalesPaceQueryDto {
  @IsIn(SALES_PACE_PERIODS)
  period!: SalesPacePeriod;

  /**
   * `none` e a loja principal: os pedidos sem marca. Mesma regra (e mesma
   * expressao) de `BrandReportQueryDto.brandId` em `report-query.dto.ts`.
   */
  @IsOptional()
  @Matches(
    /^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  )
  brandId?: string;
}
