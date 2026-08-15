import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { KitchenService } from '../kitchen/kitchen.service';
import { TicketActionDto } from '../kitchen/dto/ticket-action.dto';
import { CancelTableSessionDto } from './dto/cancel-table-session.dto';
import { CloseTableSessionDto } from './dto/close-table-session.dto';
import { CreateTableSessionEventDto } from './dto/create-table-session-event.dto';
import { MergeTableSessionDto } from './dto/merge-table-session.dto';
import { OpenTableSessionDto } from './dto/open-table-session.dto';
import { SetSessionCustomerDto } from './dto/set-session-customer.dto';
import { TransferTableSessionDto } from './dto/transfer-table-session.dto';
import { TableSessionsService } from './table-sessions.service';

@RequireTransactionalMutations('table-session')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('table-sessions')
export class TableSessionsController {
  constructor(
    private readonly tableSessionsService: TableSessionsService,
    private readonly kitchenService: KitchenService,
  ) {}

  // `@CurrentPermissions()` e obrigatorio aqui: `JwtPayload` nao carrega
  // permissao nenhuma, entao a decisao de mostrar dinheiro nao tem como sair de
  // `@CurrentUser()`. A rota abre com `table.view`; a conta so entra no corpo
  // com `bill.view`.
  @RequirePermissions('table.view')
  @Get('open')
  findOpen(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
  ) {
    return this.tableSessionsService.findOpen(user, permissions);
  }

  @RequirePermissions('table.view')
  @Get(':id')
  findOne(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @CurrentPermissions() permissions: string[],
  ) {
    return this.tableSessionsService.findOne(user, id, permissions);
  }

  @RequirePermissions('bill.view')
  @Get(':id/bill')
  findBill(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.tableSessionsService.findBill(user, id);
  }

  @RequirePermissions('table.session.open')
  @Post('open')
  open(@CurrentUser() user: JwtPayload, @Body() dto: OpenTableSessionDto) {
    return this.tableSessionsService.open(user, dto);
  }

  @RequirePermissions('table.session.close')
  @Patch(':id/close')
  close(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CloseTableSessionDto,
  ) {
    return this.tableSessionsService.close(user, id, dto);
  }

  @RequirePermissions('table.session.close')
  @Patch(':id/cancel')
  cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CancelTableSessionDto,
  ) {
    return this.tableSessionsService.cancel(user, id, dto);
  }

  @RequirePermissions('table.session.open')
  @Patch(':id/customer')
  setCustomer(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SetSessionCustomerDto,
  ) {
    return this.tableSessionsService.setCustomer(user, id, dto.customerId);
  }

  @RequirePermissions('table.session.transfer')
  @Patch(':id/transfer')
  transfer(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TransferTableSessionDto,
  ) {
    return this.tableSessionsService.transfer(user, id, dto);
  }

  @RequirePermissions('table.manage')
  @Patch(':id/tickets/:ticketId/deliver')
  async deliverReadyTicket(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('ticketId') ticketId: string,
    @Body() dto: TicketActionDto,
  ) {
    const scope = await this.tableSessionsService.readyTicketScope(
      user,
      id,
      ticketId,
    );
    return this.kitchenService.deliverTicket(user, scope, ticketId, dto, id);
  }

  @RequirePermissions('table.session.merge')
  @Patch(':id/merge')
  merge(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: MergeTableSessionDto,
  ) {
    return this.tableSessionsService.merge(user, id, dto);
  }

  @RequirePermissions('table.view')
  @Post(':id/events')
  addEvent(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreateTableSessionEventDto,
  ) {
    return this.tableSessionsService.addEvent(user, id, dto);
  }
}
