import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CouponsAdminService } from './coupons-admin.service';
import { CouponQueryDto } from './dto/coupon-query.dto';
import { CreateCouponDto } from './dto/create-coupon.dto';
import { SetCouponActiveDto } from './dto/set-coupon-active.dto';
import { UpdateCouponDto } from './dto/update-coupon.dto';

/**
 * Promocoes da filial — lado do dono.
 *
 * ONDE ESTA ROTA MORA, E POR QUE AQUI. `v1/storefront/...`, ao lado de
 * `config` e `orders`: cupom e configuracao da loja publica, e foi isso que o
 * cabecalho de `coupons.module.ts` prometeu desde o inicio da frente D1
 * ("mora onde as outras configuracoes da filial ja moram"). O controller fica
 * no modulo de cupom e nao no de storefront porque a regra que ele expoe e
 * daqui; o modulo ja entra no grafo por `PublicStoreModule`.
 *
 * ISTO NAO CONTRADIZ O "SEM CONTROLLER" DAQUELE CABECALHO. O que ele proibia —
 * e continua proibindo — era rota ANONIMA de cupom: um
 * `POST /coupon/validate` publico seria um oraculo de enumeracao com resposta
 * binaria, e o contrato de CI compara o conjunto de rotas anonimas justamente
 * para isso. Tudo aqui esta atras de `JwtAuthGuard` + `PermissionGuard`, e
 * nenhuma destas rotas entra em `EXPECTED_PUBLIC_ROUTES`.
 *
 * `branch.manage` e nao `settings.manage`, pela razao ja escrita em
 * `storefront-admin.controller.ts`: decidir quanto a loja deixa de receber e
 * gerir a filial, nao ajustar uma preferencia — e e a permissao que ja existe
 * nesse nivel de privilegio, sem precisar semear uma nova em todos os tenants.
 *
 * `@RequireTransactionalMutations` cobre as tres mutacoes: cada uma passa a
 * exigir `Idempotency-Key` e ganha recibo proprio. Cupom e comando de dinheiro
 * com efeito adiado — o duplo clique do dono nao pode virar duas promocoes, e
 * uma retentativa de rede nao pode reescrever por cima de um teto que alguem ja
 * corrigiu nos segundos seguintes.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-coupon')
@Controller('v1/storefront/coupons')
export class CouponsAdminController {
  constructor(private readonly coupons: CouponsAdminService) {}

  @RequirePermissions('branch.manage')
  @Get()
  list(@CurrentUser() user: JwtPayload, @Query() query: CouponQueryDto) {
    return this.coupons.list(user, query);
  }

  /** O consumo de UMA promocao: o contador, o livro e o ultimo resgate. */
  @RequirePermissions('branch.manage')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.coupons.findOne(user, id);
  }

  @RequirePermissions('branch.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateCouponDto) {
    return this.coupons.create(user, dto);
  }

  @RequirePermissions('branch.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCouponDto,
  ) {
    return this.coupons.update(user, id, dto);
  }

  /**
   * Pausar e reativar pelo MESMO endpoint (`active: false` pausa), como o
   * `PUT config/pause` da loja. Ver `SetCouponActiveDto`.
   */
  @RequirePermissions('branch.manage')
  @Put(':id/active')
  setActive(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SetCouponActiveDto,
  ) {
    return this.coupons.setActive(user, id, dto.active);
  }
}
