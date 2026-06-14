import { IsOptional, IsString, ValidateIf } from 'class-validator';

export class SetSessionCustomerDto {
  // null = desvincular o cliente da sessão
  @ValidateIf((o) => o.customerId !== null)
  @IsOptional()
  @IsString()
  customerId!: string | null;
}
