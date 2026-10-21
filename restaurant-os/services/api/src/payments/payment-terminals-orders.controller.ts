import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { PaymentTerminalsOrdersService } from './payment-terminals-orders.service';

export class OrdersTerminalPairDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{4,128}$/) deviceId!: string;
  @IsString() @Matches(/\S/) @MaxLength(40) label!: string;
  @IsIn(['SMART', 'PRO']) family!: 'SMART' | 'PRO';
  @IsOptional() @IsIn(['FLOOR', 'COUNTER', 'CASH']) homeSurface?:
    'FLOOR' | 'COUNTER' | 'CASH' | null;
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  printOnTerminal?: boolean;
}
export class OrdersTerminalUpdateDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Matches(/\S/)
  @MaxLength(40)
  label?: string;
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['SMART', 'PRO'])
  family?: 'SMART' | 'PRO';
  @IsOptional() @IsIn(['FLOOR', 'COUNTER', 'CASH']) homeSurface?:
    'FLOOR' | 'COUNTER' | 'CASH' | null;
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  printOnTerminal?: boolean;
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  active?: boolean;
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn([false])
  inService?: false;
}

@RequireTransactionalMutations('payment.terminal-orders')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments/terminals/orders')
export class PaymentTerminalsOrdersController {
  constructor(private readonly terminals: PaymentTerminalsOrdersService) {}
  @RequirePermissions('settings.view')
  @Get()
  panel(@CurrentUser() user: JwtPayload) {
    return this.terminals.panel(user);
  }
  @RequirePermissions('bill.payment.register')
  @Get('available')
  available(@CurrentUser() user: JwtPayload) {
    return this.terminals.available(user);
  }
  @RequirePermissions('settings.manage')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Consulta os terminais da conta da filial sem alterar o provedor.',
  })
  @Post('discover')
  discover(@CurrentUser() user: JwtPayload) {
    return this.terminals.discover(user);
  }
  @RequirePermissions('settings.manage')
  @Post('pair')
  pair(@CurrentUser() user: JwtPayload, @Body() input: OrdersTerminalPairDto) {
    return this.terminals.pair(user, input);
  }
  @RequirePermissions('settings.manage')
  @Post(':publicId/setup')
  setup(@CurrentUser() user: JwtPayload, @Param('publicId') id: string) {
    return this.terminals.setup(user, id);
  }
  @RequirePermissions('settings.manage')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Reconsulta o modo real; lease e CAS impedem respostas antigas de reativar a maquininha.',
  })
  @Post(':publicId/verify')
  verify(@CurrentUser() user: JwtPayload, @Param('publicId') id: string) {
    return this.terminals.verify(user, id);
  }
  @RequirePermissions('settings.manage')
  @Patch(':publicId')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') id: string,
    @Body() input: OrdersTerminalUpdateDto,
  ) {
    return this.terminals.update(user, id, input);
  }
  @RequirePermissions('settings.manage')
  @Delete(':publicId')
  unpair(@CurrentUser() user: JwtPayload, @Param('publicId') id: string) {
    return this.terminals.unpair(user, id);
  }
}
