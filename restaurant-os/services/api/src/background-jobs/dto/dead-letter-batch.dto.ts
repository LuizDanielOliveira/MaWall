import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  BACKGROUND_LANE_QUEUE_NAMES,
  BACKGROUND_QUEUE_NAME,
  DEAD_LETTER_BATCH_MAX_GROUPS,
  DeadLetterDiscardCategory,
  type BackgroundSourceQueueName,
  type DeadLetterDiscardCategory as DeadLetterDiscardCategoryValue,
} from '../background-jobs.types';
import { DEAD_LETTER_SOURCE_JOB_NAMES } from '../dead-letter';

const SOURCE_QUEUE_NAMES: readonly BackgroundSourceQueueName[] = [
  BACKGROUND_QUEUE_NAME,
  ...Object.values(BACKGROUND_LANE_QUEUE_NAMES),
];

/**
 * O lote e declarado por TAREFA DE ORIGEM porque e assim que o acervo se
 * divide no inventario do runbook. A confirmacao repete essa tarefa: e o que
 * o operador decidiu, e nao o ID de um envelope entre dezenas de milhares.
 * As duas classes sao irmas, nao herdeiras: class-validator acumula as regras
 * da superclasse, e herdar faria a confirmacao ter de casar com os dois
 * prefixos ao mesmo tempo.
 */
export class RedriveDeadLetterBatchDto {
  @IsString()
  @Length(15, 80)
  @Matches(/^REDRIVE-BATCH:[A-Za-z0-9_.-]{3,60}$/)
  confirmation!: string;

  @IsIn([...DEAD_LETTER_SOURCE_JOB_NAMES])
  sourceJobName!: string;

  @IsOptional()
  @IsIn([...SOURCE_QUEUE_NAMES])
  sourceQueue?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  attempts?: number;

  @IsInt()
  @Min(1)
  @Max(DEAD_LETTER_BATCH_MAX_GROUPS)
  limit!: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(DEAD_LETTER_BATCH_MAX_GROUPS)
  @IsString({ each: true })
  @Matches(/^dlq-[A-Za-z0-9_-]{10,180}$/, { each: true })
  deadLetterJobIds?: string[];

  @IsString()
  @Length(8, 200)
  reason!: string;
}

export class DiscardDeadLetterBatchDto {
  @IsString()
  @Length(15, 80)
  @Matches(/^DISCARD-BATCH:[A-Za-z0-9_.-]{3,60}$/)
  confirmation!: string;

  @IsIn([...DEAD_LETTER_SOURCE_JOB_NAMES])
  sourceJobName!: string;

  @IsOptional()
  @IsIn([...SOURCE_QUEUE_NAMES])
  sourceQueue?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  attempts?: number;

  @IsInt()
  @Min(1)
  @Max(DEAD_LETTER_BATCH_MAX_GROUPS)
  limit!: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(DEAD_LETTER_BATCH_MAX_GROUPS)
  @IsString({ each: true })
  @Matches(/^dlq-[A-Za-z0-9_-]{10,180}$/, { each: true })
  deadLetterJobIds?: string[];

  @IsString()
  @Length(8, 200)
  reason!: string;

  @IsIn(Object.values(DeadLetterDiscardCategory))
  category!: DeadLetterDiscardCategoryValue;
}
