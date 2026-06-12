import { AlertSeverity, AlertStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional } from 'class-validator';
import { MODULES, type AlertModule } from '../alert.constants';

export class AlertQueryDto {
  @IsOptional()
  @IsEnum(AlertStatus)
  status?: AlertStatus;

  @IsOptional()
  @IsEnum(AlertSeverity)
  severity?: AlertSeverity;

  @IsOptional()
  @IsIn(MODULES)
  module?: AlertModule;
}
