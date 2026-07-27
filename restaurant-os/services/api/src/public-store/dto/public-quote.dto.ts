import { Type } from 'class-transformer';
import {
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class PublicQuotePinDto {
  @IsLatitude()
  latitude!: number;

  @IsLongitude()
  longitude!: number;
}

export class PublicQuoteGpsDto {
  @IsLatitude()
  latitude!: number;

  @IsLongitude()
  longitude!: number;

  /**
   * O raio de erro que o PROPRIO aparelho declara.
   *
   * Obrigatorio de proposito: sem ele, uma leitura de antena de celular chega
   * indistinguivel de uma leitura de satelite, e a hierarquia de precisao
   * (`pickCoordinate`) confiaria num ponto a quilometros da casa.
   */
  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracyMeters!: number;
}

export class PublicQuoteDto {
  /** 8 digitos. Com ou sem hifen: `normalizePostalCode` limpa. */
  @IsString()
  @MaxLength(16)
  postalCode!: string;

  @IsString()
  @MaxLength(12)
  number!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  complement?: string;

  /** "Portao verde ao lado da farmacia" — o que salva quando o mapa erra a porta. */
  @IsOptional()
  @IsString()
  @MaxLength(140)
  reference?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => PublicQuotePinDto)
  pin?: PublicQuotePinDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => PublicQuoteGpsDto)
  gps?: PublicQuoteGpsDto;
}
