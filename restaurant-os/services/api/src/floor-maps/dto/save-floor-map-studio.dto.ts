import { IsInt, IsObject, Max, Min } from 'class-validator';

export class SaveFloorMapStudioDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_646)
  expectedVersion!: number;

  @IsObject()
  layout!: Record<string, unknown>;
}
