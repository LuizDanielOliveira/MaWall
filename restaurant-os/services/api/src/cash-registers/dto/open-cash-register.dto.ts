import { IsInt, IsOptional, IsString, Min } from 'class-validator';

export class OpenCashRegisterDto {
  @IsInt()
  @Min(0)
  openingAmountCents!: number;

  @IsOptional()
  @IsString()
  note?: string;
}
