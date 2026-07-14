import { IsIn, IsString, Length, Matches } from 'class-validator';
import {
  DeadLetterDiscardCategory,
  type DeadLetterDiscardCategory as DeadLetterDiscardCategoryValue,
} from '../background-jobs.types';

export class DiscardDeadLetterDto {
  @IsString()
  @Length(18, 220)
  @Matches(/^DISCARD:dlq-[A-Za-z0-9_-]+$/)
  confirmation!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  expectedGroupKey!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  expectedScopeRevision!: string;

  @IsString()
  @Length(8, 200)
  reason!: string;

  @IsIn(Object.values(DeadLetterDiscardCategory))
  category!: DeadLetterDiscardCategoryValue;
}
