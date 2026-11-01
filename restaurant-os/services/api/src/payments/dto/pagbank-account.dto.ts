import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UnlinkPagBankDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  reason?: string;
}

/** E-mail e CPF/CNPJ do titular da conta PagBank, quando o cadastro nao veio. */
export class PagBankIdentityDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  /** Com ou sem mascara; o servico guarda so os digitos (11 ou 14). */
  @IsString()
  @Matches(/^[0-9./\- ]{11,20}$/)
  taxId!: string;
}

/** Quem recebe cada metodo online da filial. */
export class OnlineRailSelectionDto {
  @IsOptional()
  @IsIn(['mercadopago', 'pagbank'])
  pix?: 'mercadopago' | 'pagbank';

  @IsOptional()
  @IsIn(['mercadopago', 'pagbank'])
  card?: 'mercadopago' | 'pagbank';
}
