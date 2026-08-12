import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CustomersService } from './customers.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import {
  CreateCustomerNoteDto,
  UpdateCustomerNoteDto,
} from './dto/customer-note.dto';
import { CustomerQueryDto } from './dto/customer-query.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('customer')
@Controller('customers')
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @RequirePermissions('customer.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload, @Query() query: CustomerQueryDto) {
    return this.customersService.findAll(user, query);
  }

  @RequirePermissions('customer.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.customersService.findOne(user, id);
  }

  @RequirePermissions('customer.view')
  @Get(':id/history')
  history(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.customersService.history(user, id);
  }

  @RequirePermissions('customer.view')
  @Get(':id/notes')
  listNotes(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.customersService.listNotes(user, id);
  }

  @RequirePermissions('customer.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateCustomerDto) {
    return this.customersService.create(user, dto);
  }

  @RequirePermissions('customer.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.customersService.update(user, id, dto);
  }

  @RequirePermissions('customer.manage')
  @Post(':id/notes')
  addNote(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreateCustomerNoteDto,
  ) {
    return this.customersService.addNote(user, id, dto);
  }

  @RequirePermissions('customer.manage')
  @Patch(':id/notes/:noteId')
  updateNote(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body() dto: UpdateCustomerNoteDto,
  ) {
    return this.customersService.updateNote(user, id, noteId, dto);
  }
}
