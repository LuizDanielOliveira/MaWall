import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class AssistantChatDto {
  @IsString()
  @Matches(/\S/u, { message: 'question must contain visible text' })
  @MaxLength(1000)
  question!: string;

  @IsOptional()
  @IsUUID('4')
  conversationId?: string;

  /**
   * A marca ativa do painel. Categoria nova que a Sinapse criar nasce nela (e
   * fora da loja principal); vazio e "Todas as marcas" ou a loja principal.
   */
  @IsOptional()
  @IsUUID('4')
  brandId?: string;

  @IsUUID('4')
  clientRequestId!: string;

  /** "Pesquisar na web" ligado nesta pergunta. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  webSearch?: boolean;

  /** "Pensar mais a fundo" ligado nesta pergunta. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  deepThinking?: boolean;
}

export class ShareAssistantChatDto {
  @IsUUID('4')
  targetUserId!: string;
}
