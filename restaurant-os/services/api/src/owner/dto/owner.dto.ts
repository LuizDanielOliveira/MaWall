import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { CHANNEL_KEYS, type ChannelKey } from '../owner.types';

/** `main` e a loja sem marca; o resto e o id (uuid) da marca. */
const STORE_ID = /^(main|[0-9a-fA-F-]{36})$/;

/** O teto do parceiro para uma pausa: 7 dias. */
export const OWNER_PAUSE_MAX_MINUTES = 10_080;

export class OwnerHomeQueryDto {
  /** A marca (uuid) ou `main`; sem valor, a casa inteira. */
  @IsOptional()
  @Matches(STORE_ID)
  brandId?: string;
}

export class OwnerReopenDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique()
  @Matches(STORE_ID, { each: true })
  storeIds!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsIn([...CHANNEL_KEYS], { each: true })
  channels!: ChannelKey[];
}

/**
 * `minutes` OU `untilClose: true`, nunca os dois nem nenhum (quem confere e o
 * servico, com a frase para o dono). `untilClose` vale ate o fim da faixa de
 * horario de hoje; sem horario cadastrado, 400.
 */
export class OwnerPauseDto extends OwnerReopenDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(OWNER_PAUSE_MAX_MINUTES)
  minutes?: number;

  @IsOptional()
  @Equals(true)
  untilClose?: true;
}
