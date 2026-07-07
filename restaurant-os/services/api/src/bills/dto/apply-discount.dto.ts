import { IsInt, IsOptional, IsString, Min } from 'class-validator';

export class ApplyDiscountDto {
  @IsInt()
  @Min(0)
  discountCents!: number;

  @IsOptional()
  @IsString()
  note?: string;
}
