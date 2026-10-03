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
import { SkipHttpIdempotency } from '../../domain-events/skip-http-idempotency.decorator';
import { StoreCustomerPasswordService } from './store-customer-password.service';
import {
  EraseStoreCustomerAccountDto,
  SearchStoreCustomerAccountsDto,
  StaffResetAccessDto,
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
  constructor(
    private readonly dataSubject: DataSubjectService,
    private readonly passwords: StoreCustomerPasswordService,
  ) {}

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
  exportPersonalData(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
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

  /**
   * "REDEFINIR ACESSO" (achado X9, onda R1): um link de UMA troca de senha,
   * valido por 30 minutos, que o atendente manda para a pessoa (WhatsApp). A
   * conta, os pontos, o historico e os enderecos ficam; ao gravar a senha nova
   * todas as sessoes da conta caem. Ver `StoreCustomerPasswordService.issueStaffReset`.
   *
   * SEM RECIBO (ONE_TIME_SECRET), como o QR da mesa e o link de senha da
   * plataforma: o recibo comum guardaria o token em claro. Repetir a chamada
   * emite um link novo e mata o anterior — o desfecho certo para um link que
   * nao chegou.
   *
   * O CORPO (M2, revisao de seguranca da R1+R2): os 4 ultimos digitos do
   * telefone que a pessoa confirmou e o motivo, como na eliminacao. Conta com
   * e-mail confirmado recebe 409 — ela se recupera sozinha.
   */
  @RequirePermissions('customer.manage')
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A resposta revela o link de redefinicao de senha uma unica vez; um recibo comum persistiria o token em claro. Repetir emite outro link e invalida o anterior.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(201)
  @Post(':id/reset-access')
  resetAccess(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: StaffResetAccessDto,
  ) {
    return this.passwords.issueStaffReset(user, id, dto);
  }

  /** "Encerrar sessoes" (S-07): revoga todo Bearer vivo da conta. */
  @RequirePermissions('customer.manage')
  @HttpCode(200)
  @Post(':id/sessions/revoke')
  revokeSessions(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.dataSubject.revokeStoreCustomerAccountSessions(user, id);
  }
}
