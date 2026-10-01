import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

function PublicCustomerPasswordLength(): PropertyDecorator {
  return ValidateBy({
    name: 'publicCustomerPasswordLength',
    validator: {
      validate: (value: unknown) => {
        if (typeof value !== 'string') return false;
        const characterCount = Array.from(value).length;
        return characterCount >= 5 && characterCount <= 128;
      },
      defaultMessage: () =>
        'password must contain between 5 and 128 characters',
    },
  });
}

export class CustomerPasswordLoginDto {
  @IsString() @MinLength(8) @MaxLength(32) phone!: string;
  @IsString() @PublicCustomerPasswordLength() password!: string;
  @IsOptional() @IsString() @MaxLength(4096) captchaToken?: string;
}

export class CustomerPasswordRegisterDto extends CustomerPasswordLoginDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @ValidateIf(
    (value: CustomerPasswordRegisterDto) =>
      value.privacyNoticeVersion !== undefined ||
      value.privacyNoticePresentedVersion === undefined,
  )
  @IsString()
  @MaxLength(40)
  @Matches(/^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/)
  privacyNoticeVersion?: string;
  @ValidateIf(
    (value: CustomerPasswordRegisterDto) =>
      value.privacyNoticePresentedVersion !== undefined,
  )
  @IsString()
  @MaxLength(40)
  @Matches(/^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/)
  privacyNoticePresentedVersion?: string;
  @IsOptional() @IsBoolean() marketingOptIn?: boolean;
}

export class CustomerRecoveryEmailDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @PublicCustomerPasswordLength() password!: string;
}

export class CustomerPasswordForgotDto {
  @IsString() @MinLength(8) @MaxLength(32) phone!: string;
  @IsOptional() @IsString() @MaxLength(4096) captchaToken?: string;
}

export class CustomerEmailTokenDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) token!: string;
}

export class CustomerPasswordResetDto extends CustomerEmailTokenDto {
  @IsString() @PublicCustomerPasswordLength() password!: string;
}
