import {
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

  @IsUUID('4')
  clientRequestId!: string;
}

export class ShareAssistantChatDto {
  @IsUUID('4')
  targetUserId!: string;
}
