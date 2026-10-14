import { IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { COMPARISON_MAX_TOKEN } from '../chat-actions/dish-comparison';

export class SelectDishComparisonDto {
  @IsString()
  @MaxLength(COMPARISON_MAX_TOKEN)
  snapshotToken!: string;

  @IsInt()
  @Min(0)
  @Max(2)
  indice!: number;
}
