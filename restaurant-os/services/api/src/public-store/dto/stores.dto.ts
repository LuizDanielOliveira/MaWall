import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** `none` e a loja principal; sem valor, todas as lojas da filial. */
const BRAND_LENS = /^(none|[0-9a-fA-F-]{36})$/;

/** O teto do parceiro para uma pausa: 7 dias (ver `BRAND_OFF_INTERRUPTION_MINUTES`). */
const MAX_PAUSE_MINUTES = 10_080;

export class StoresOverviewQueryDto {
  @IsOptional()
  @Matches(BRAND_LENS)
  brandId?: string;
}

export class StoresSummaryQueryDto {
  @IsOptional()
  @Matches(BRAND_LENS)
  brandId?: string;

  /** Janela em dias, contada de agora para tras. Padrao: 30. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
}

/** "Pausar todas": `minutes: 0` e o reabrir. */
export class StoresPauseDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_PAUSE_MINUTES)
  minutes!: number;

  @IsOptional()
  @IsString()
  @MaxLength(140)
  reason?: string;

  /** Tambem a loja publica (filial e marcas). Padrao: sim. */
  @IsOptional()
  @IsBoolean()
  publicStore?: boolean;

  /** `main` pausa so a loja principal (filial + conexoes sem marca). Padrao: todas. */
  @IsOptional()
  @IsIn(['all', 'main'])
  target?: 'all' | 'main';

  /**
   * Tambem fecha/reabre o iFood e a 99Food (das marcas e as conexoes sem
   * marca). Padrao: sim. `false` e "so a loja online": o toque no canal Loja
   * online da loja principal nao fecha o parceiro escondido.
   */
  @IsOptional()
  @IsBoolean()
  partner?: boolean;
}

/** "Pausar esta marca": `minutes: 0` e o reabrir. */
export class BrandPauseDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_PAUSE_MINUTES)
  minutes!: number;

  @IsOptional()
  @IsString()
  @MaxLength(140)
  reason?: string;

  /** Tambem fecha/reabre o iFood da marca. Padrao: sim. */
  @IsOptional()
  @IsBoolean()
  partner?: boolean;

  /** Tambem a loja publica da marca. Padrao: sim. */
  @IsOptional()
  @IsBoolean()
  publicStore?: boolean;
}
