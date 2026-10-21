import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';

export class PreviewOutboxNotificationsDto {
  @IsUUID()
  tenantId!: string;

  @IsUUID()
  branchId!: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(16)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  eventIds!: string[];
}

export class DisposeOutboxNotificationsDto extends PreviewOutboxNotificationsDto {
  @Matches(/^[a-f0-9]{64}$/)
  batchDigest!: string;

  @IsString()
  @Length(8, 120)
  changeRecordId!: string;

  @Matches(/^[a-f0-9]{64}$/)
  changeRecordSha256!: string;

  @IsString()
  @Length(8, 400)
  reason!: string;

  @IsString()
  @Length(150, 180)
  confirmation!: string;
}
