import { IsOptional, IsUUID, Matches } from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class ImpactQueryDto {
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'from deve usar o formato YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'to deve usar o formato YYYY-MM-DD' })
  to?: string;

  @IsOptional()
  @IsUUID('4', { message: 'branchId deve ser um UUID válido' })
  branchId?: string;
}
