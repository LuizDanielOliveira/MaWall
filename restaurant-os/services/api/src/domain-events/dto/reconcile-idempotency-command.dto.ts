import { IsString, Length } from 'class-validator';

export class ReconcileIdempotencyCommandDto {
  @IsString()
  @Length(40, 1_000)
  confirmation!: string;

  @IsString()
  @Length(10, 500)
  reason!: string;
}
