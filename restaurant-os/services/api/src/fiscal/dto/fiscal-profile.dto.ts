import { IsOptional } from 'class-validator';
import type {
  NON_PRODUCT_LINE_MODES,
  SEFAZ_ENVIRONMENTS,
} from '../fiscal-profile-rules';

/**
 * O CORPO DO `PUT /fiscal/profile`: o emitente da nota, salvo aos poucos.
 *
 * Todo campo e opcional, e so os PRESENTES mudam; `null` limpa. Aqui so a
 * LISTA de campos vale (o `forbidNonWhitelisted` do pipe recusa campo
 * desconhecido); o TIPO, o FORMATO e o TAMANHO (texto, inteiro, digito do
 * CNPJ, CEP, municipio da UF, ambiente, modo das linhas e seus codigos) sao
 * do servico, em `fiscal-profile-rules.ts`, porque e la que a recusa ganha
 * codigo e campo para a tela explicar. Por isso nao ha `@IsString`,
 * `@IsInt`, `@IsIn` nem `@MaxLength`: recusariam antes, com um 400 sem
 * codigo FISCAL_*; o corpo ja tem o teto do parser do Nest.
 *
 * Fora daqui de proposito: empresa na Focus, certificado e ligar a nota. Sao
 * do assistente do passo F6, dentro do teto global (D9).
 */
export class UpdateFiscalProfileDto {
  @IsOptional()
  cnpj?: string | null;

  @IsOptional()
  stateRegistration?: string | null;

  @IsOptional()
  taxRegime?: number | null;

  @IsOptional()
  legalName?: string | null;

  @IsOptional()
  tradeName?: string | null;

  @IsOptional()
  addressStreet?: string | null;

  @IsOptional()
  addressNumber?: string | null;

  @IsOptional()
  addressComplement?: string | null;

  @IsOptional()
  addressDistrict?: string | null;

  @IsOptional()
  addressPostalCode?: string | null;

  @IsOptional()
  cityIbgeCode?: string | null;

  @IsOptional()
  cityName?: string | null;

  @IsOptional()
  state?: string | null;

  @IsOptional()
  nfceSeries?: number;

  @IsOptional()
  sefazEnvironment?: (typeof SEFAZ_ENVIRONMENTS)[number];

  @IsOptional()
  serviceFeeMode?: (typeof NON_PRODUCT_LINE_MODES)[number];

  @IsOptional()
  deliveryFeeMode?: (typeof NON_PRODUCT_LINE_MODES)[number];

  @IsOptional()
  residualLineMode?: (typeof NON_PRODUCT_LINE_MODES)[number];

  /** `{ SERVICE_FEE?: {...}, DELIVERY_FEE?: {...}, RESIDUAL?: {...} }`. */
  @IsOptional()
  nonProductLineCodes?: Record<string, unknown> | null;
}
