import {
  Body,
  Controller,
  Delete,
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
import { DataSubjectService } from './data-subject.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import {
  CreateCustomerNoteDto,
  UpdateCustomerNoteDto,
} from './dto/customer-note.dto';
import { CustomerQueryDto } from './dto/customer-query.dto';
import { EraseCustomerDto } from './dto/erase-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('customer')
@Controller('customers')
export class CustomersController {
  constructor(
    private readonly customersService: CustomersService,
    private readonly dataSubjectService: DataSubjectService,
  ) {}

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

  /*
   * DIREITOS DO TITULAR (LGPD art. 18) — 29/08/2026.
   *
   * As duas rotas abaixo sao as primeiras deste sistema. Ate 28/08 existiam 491
   * rotas e nenhuma delas atendia acesso, portabilidade ou eliminacao; nao havia
   * sequer um `@Delete` de cliente no repositorio inteiro.
   *
   * AS DUAS EXIGEM `customer.manage`, e nao `customer.view`, inclusive a
   * exportacao. `customer.view` e a permissao de quem atende o salao: ela
   * mostra um cliente por vez, na tela. A exportacao produz um DOCUMENTO com
   * tudo que o sistema sabe sobre uma pessoa — reservas, visitas, enderecos de
   * entrega, anotacoes internas da equipe — num arquivo que sai do sistema e
   * passa a viver no computador de alguem. Isso e um ato de encarregado, nao de
   * atendimento.
   *
   * A CORRECAO (art. 18, III) ja existia e continua onde estava: `PATCH :id`.
   */

  @RequirePermissions('customer.manage')
  @Get(':id/personal-data')
  exportPersonalData(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.dataSubjectService.exportPersonalData(user, id);
  }

  /*
   * `@Delete` com corpo. Nao e o mais comum, e e o certo aqui: a confirmacao
   * digitada e a razao do pedido precisam viajar com a requisicao, e coloca-las
   * na query string escreveria o nome do titular na URL — ou seja, no log de
   * acesso de todo proxy no caminho, exatamente no pedido cujo proposito e
   * fazer esse nome sumir.
   *
   * O recibo de idempotencia vem do `@RequireTransactionalMutations('customer')`
   * na classe (escopo `customer.erase`), e aqui ele nao e cerimonia: sem recibo,
   * uma retentativa de rede sobre uma eliminacao ja concluida responderia 404
   * para quem, do outro lado, so viu a conexao cair.
   */
  @RequirePermissions('customer.manage')
  @Delete(':id')
  erase(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: EraseCustomerDto,
  ) {
    return this.dataSubjectService.erase(user, id, dto);
  }
}
