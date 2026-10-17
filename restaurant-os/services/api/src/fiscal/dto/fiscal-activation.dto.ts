import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * O CSC de um ambiente, como a SEFAZ entrega: o id ("000001") e o codigo. A
 * forma fina (6 digitos, 16 a 36 letras e numeros) e de `buildFocusCompanyBody`,
 * que devolve o campo exato que falhou.
 */
export class FiscalCscDto {
  @IsString()
  @MaxLength(6)
  id!: string;

  @IsString()
  @MaxLength(36)
  code!: string;
}

/**
 * O CORPO DO `POST /fiscal/issuer/company` (passo F6): o certificado A1 em
 * base64 (o .pfx que o navegador leu), a senha e o CSC. Nada disso e
 * guardado: vai para a Focus e some com a requisicao.
 */
export class RegisterFiscalCompanyDto {
  /** ~64 KB de certificado viram ~88 KB em base64. */
  @IsString()
  @MaxLength(90_000)
  certificateBase64!: string;

  @IsString()
  @MaxLength(128)
  certificatePassword!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => FiscalCscDto)
  cscHomologation?: FiscalCscDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => FiscalCscDto)
  cscProduction?: FiscalCscDto | null;

  /** Para quem ja emite NFC-e e mantem a serie: o proximo numero de cada ambiente. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(999_999_999)
  nextHomologationNumber?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(999_999_999)
  nextProductionNumber?: number | null;

  /** Valida na Focus sem criar nada. */
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class CancelFiscalDocumentDto {
  @IsString()
  @MaxLength(400)
  reason!: string;
}

export class FiscalRecipientDto {
  @IsString()
  @MaxLength(32)
  taxId!: string;
}

export class EmailFiscalDocumentDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsEmail({}, { each: true })
  @MaxLength(254, { each: true })
  emails!: string[];
}
