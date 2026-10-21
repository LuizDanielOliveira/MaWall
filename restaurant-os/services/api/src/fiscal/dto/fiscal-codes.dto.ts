import { IsOptional } from 'class-validator';

/**
 * O CORPO DO `PUT /fiscal/categories/:categoryId/codes`.
 *
 * PUT e o conjunto INTEIRO: campo ausente ou `null` fica vazio. Na categoria,
 * vazio e "ainda nao informado"; no produto, e "herda da categoria". Mandar
 * tudo vazio apaga a linha, o mesmo que nunca ter tido codigo.
 *
 * Aqui so a LISTA de campos vale (o `forbidNonWhitelisted` do pipe recusa
 * campo desconhecido). O tipo, o tamanho e o formato (NCM de 8, CFOP 5xxx,
 * CSOSN e CST do leiaute...) sao de `fiscal-codes.ts`, o mesmo crivo do CSV
 * do contador, porque e la que a recusa ganha codigo FISCAL_* e campo; um
 * `@IsString` ou `@MaxLength` aqui recusaria antes, com um 400 sem codigo.
 */
export class FiscalCategoryCodesDto {
  @IsOptional()
  ncm?: string | null;

  @IsOptional()
  cfop?: string | null;

  @IsOptional()
  csosn?: string | null;

  @IsOptional()
  cstIcms?: string | null;

  @IsOptional()
  cest?: string | null;

  @IsOptional()
  origin?: number | null;

  @IsOptional()
  unit?: string | null;

  @IsOptional()
  cClassTrib?: string | null;

  @IsOptional()
  cstIbsCbs?: string | null;

  @IsOptional()
  icmsRate?: string | null;

  @IsOptional()
  icmsBaseReduction?: string | null;

  @IsOptional()
  fcpRate?: string | null;

  @IsOptional()
  fcpBaseReduction?: string | null;

  @IsOptional()
  icmsBenefitCode?: string | null;

  @IsOptional()
  pisCst?: string | null;

  @IsOptional()
  pisRate?: string | null;

  @IsOptional()
  cofinsCst?: string | null;

  @IsOptional()
  cofinsRate?: string | null;

  @IsOptional()
  pisCofinsBaseMode?: string | null;

  @IsOptional()
  ibsUfRate?: string | null;

  @IsOptional()
  ibsMunRate?: string | null;

  @IsOptional()
  cbsRate?: string | null;

  @IsOptional()
  ibsReduction?: string | null;

  @IsOptional()
  cbsReduction?: string | null;
}

/** O mesmo conjunto, mais o GTIN (codigo de barras), que so o produto tem. */
export class FiscalProductCodesDto extends FiscalCategoryCodesDto {
  @IsOptional()
  gtin?: string | null;
}
