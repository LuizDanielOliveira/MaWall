import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { DataSubjectService } from '../../customers/data-subject.service';
import { RequireTransactionalMutations } from '../../domain-events/require-transactional-mutations.decorator';
import {
  EraseStoreCustomerAccountDto,
  SearchStoreCustomerAccountsDto,
} from './dto/store-customer-admin.dto';

/**
 * OS DIREITOS DO TITULAR SOBRE A CONTA DA LOJA (LGPD art. 18) — plano §2.10/§3.3.
 *
 * Espelho de `customers.controller.ts:105-140`, com a mesma decisao de
 * permissao: `customer.manage` nas QUATRO rotas, inclusive a busca e a
 * exportacao. `customer.view` e de quem atende o salao; a conta da loja e
 * TENANT-WIDE (uma pessoa, varias filiais), entao qualquer leitura aqui
 * alcanca mais do que a filial do operador — e um ato de encarregado.
 *
 * TENANT-WIDE POR DESENHO (S-29): `tenantId` vem do JWT e nao ha `branchId`
 * nas consultas, porque a conta nao tem filial. Toda leitura que encontra
 * alguem e AUDITADA (`customer.account.searched`, `customer.personal_data.exported`);
 * as escritas tambem (`customer.erased`, `customer.account.sessions_revoked`).
 *
 * A logica mora em `DataSubjectService` (a "branch for accounts" do plano),
 * ao lado da eliminacao do `Customer` de balcao — e o unico lugar fora de
 * `public-store/**` autorizado a tocar as tabelas da conta.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-accounts')
@Controller('v1/storefront/accounts')
export class StoreCustomerAdminController {
  constructor(private readonly dataSubject: DataSubjectService) {}

  /** `?search=<E.164 exato>`. Sem prefixo, sem LIKE; cada acerto e auditado. */
  @RequirePermissions('customer.manage')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get()
  search(
    @CurrentUser() user: JwtPayload,
    @Query() query: SearchStoreCustomerAccountsDto,
  ) {
    return this.dataSubject.searchStoreCustomerAccounts(user, query.search);
  }

  /** Acesso e portabilidade (art. 18, II e V): JSON com tudo que a conta guarda. */
  @RequirePermissions('customer.manage')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get(':id/personal-data')
  exportPersonalData(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.dataSubject.exportStoreCustomerAccountPersonalData(user, id);
  }

  /**
   * Eliminacao (art. 18, VI) — `@Delete` com corpo, como no `Customer`. O
   * recibo de idempotencia vem do `@RequireTransactionalMutations` da classe.
   */
  @RequirePermissions('customer.manage')
  @Delete(':id')
  erase(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: EraseStoreCustomerAccountDto,
  ) {
    return this.dataSubject.eraseStoreCustomerAccount(user, id, dto);
  }

  /** "Encerrar sessoes" (S-07): revoga todo Bearer vivo da conta. */
  @RequirePermissions('customer.manage')
  @HttpCode(200)
  @Post(':id/sessions/revoke')
  revokeSessions(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.dataSubject.revokeStoreCustomerAccountSessions(user, id);
  }
}
