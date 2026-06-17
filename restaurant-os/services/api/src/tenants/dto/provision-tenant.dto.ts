import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ProvisionTenantDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  ownerName!: string;

  @IsEmail()
  @MaxLength(254)
  ownerEmail!: string;

  // Dono é a conta mais privilegiada: exige o mesmo piso de 8 dos funcionários.
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  ownerPassword!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  branchName?: string;
}
