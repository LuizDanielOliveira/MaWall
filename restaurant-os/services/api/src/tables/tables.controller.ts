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
import type { JwtPayload } from '../auth/auth.types';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CreateTableDto } from './dto/create-table.dto';
import { UpdateTableStatusDto } from './dto/update-table-status.dto';
import { UpdateTableDto } from './dto/update-table.dto';
import { TablesService } from './tables.service';

@RequireTransactionalMutations('table')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('tables')
export class TablesController {
  constructor(private readonly tablesService: TablesService) {}

  // A rota abre com `table.view`. Os valores da conta que vinham embutidos no
  // payload compacto exigem `bill.view` a mais — e essa leitura so existe em
  // `request.authUser`, nunca no `JwtPayload` de `@CurrentUser()`.
  @RequirePermissions('table.view')
  @Get()
  findAll(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
  ) {
    return this.tablesService.findAll(user, permissions);
  }

  @RequirePermissions('table.view')
  @Get(':id')
  findOne(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @CurrentPermissions() permissions: string[],
  ) {
    return this.tablesService.findOne(user, id, permissions);
  }

  @RequirePermissions('table.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateTableDto) {
    return this.tablesService.create(user, dto);
  }

  @RequirePermissions('table.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateTableDto,
  ) {
    return this.tablesService.update(user, id, dto);
  }

  @RequirePermissions('table.manage')
  @Delete(':id')
  remove(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.tablesService.remove(user, id);
  }

  @RequirePermissions('table.manage')
  @Patch(':id/status')
  updateStatus(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateTableStatusDto,
  ) {
    return this.tablesService.updateStatus(user, id, dto);
  }
}
