import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  FiscalCategoryCodesDto,
  FiscalProductCodesDto,
} from './dto/fiscal-codes.dto';
import { FiscalCodesImportDto } from './dto/fiscal-import.dto';
import { UpdateFiscalProfileDto } from './dto/fiscal-profile.dto';
import { FiscalCodesService } from './fiscal-codes.service';
import { FiscalProfileService } from './fiscal-profile.service';
import { FiscalReadinessService } from './fiscal-readiness.service';

/**
 * O CADASTRO FISCAL DA FILIAL (nota fiscal, passo F1): emitente, codigos por
 * categoria com excecao por produto (D7), o CSV do contador e a prontidao.
 *
 * SEM PERMISSAO NOVA: `settings.view` le e `settings.manage` grava, as mesmas
 * da aba de Configuracoes onde a Nota fiscal mora. Permissao nova pediria
 * migracao de dados nos cargos de toda conta, e o dono que ja configura a
 * filial e quem configura a nota.
 *
 * SEM SEGUNDO FATOR, nem na importacao: decisao pelo "100% simplificado" do
 * dono. Nada aqui move dinheiro nem liga a nota (ligar e do assistente do F6,
 * dentro do teto global D9); a previa mostra o que o CSV faz antes de gravar,
 * e a trilha guarda quem gravou o que, com o hash do arquivo.
 *
 * Toda mutacao leva o recibo HTTP transacional da classe; a previa e leitura
 * (`READ_ONLY_POST`): POST so porque o arquivo viaja no corpo.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('fiscal')
@Controller('fiscal')
export class FiscalController {
  constructor(
    private readonly profiles: FiscalProfileService,
    private readonly codes: FiscalCodesService,
    private readonly readinessService: FiscalReadinessService,
  ) {}

  @RequirePermissions('settings.view')
  @Get('profile')
  getProfile(@CurrentUser() user: JwtPayload) {
    return this.profiles.getProfile(user);
  }

  @RequirePermissions('settings.manage')
  @Put('profile')
  updateProfile(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateFiscalProfileDto,
  ) {
    return this.profiles.updateProfile(user, dto);
  }

  /*
   * O CEP do emitente, com o codigo IBGE do municipio. `settings.manage`
   * porque so serve para preencher o cadastro; o teto por minuto protege as
   * bases publicas de CEP e do IBGE de um laco da tela.
   */
  @RequirePermissions('settings.manage')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('postal-codes/:postalCode')
  lookupPostalCode(@Param('postalCode') postalCode: string) {
    return this.profiles.lookupPostalCode(postalCode);
  }

  @RequirePermissions('settings.view')
  @Get('readiness')
  readiness(@CurrentUser() user: JwtPayload) {
    return this.readinessService.readiness(user);
  }

  @RequirePermissions('settings.view')
  @Get('codes')
  listCodes(@CurrentUser() user: JwtPayload) {
    return this.codes.listCodes(user);
  }

  @RequirePermissions('settings.view')
  @Get('products/:productId/codes')
  getProductCodes(
    @CurrentUser() user: JwtPayload,
    @Param('productId') productId: string,
  ) {
    return this.codes.getProductCodes(user, productId);
  }

  @RequirePermissions('settings.manage')
  @Put('categories/:categoryId/codes')
  putCategoryCodes(
    @CurrentUser() user: JwtPayload,
    @Param('categoryId') categoryId: string,
    @Body() dto: FiscalCategoryCodesDto,
  ) {
    return this.codes.putCategoryCodes(user, categoryId, dto);
  }

  @RequirePermissions('settings.manage')
  @Put('products/:productId/codes')
  putProductCodes(
    @CurrentUser() user: JwtPayload,
    @Param('productId') productId: string,
    @Body() dto: FiscalProductCodesDto,
  ) {
    return this.codes.putProductCodes(user, productId, dto);
  }

  @RequirePermissions('settings.manage')
  @Delete('products/:productId/codes')
  clearProductCodes(
    @CurrentUser() user: JwtPayload,
    @Param('productId') productId: string,
  ) {
    return this.codes.clearProductCodes(user, productId);
  }

  @RequirePermissions('settings.manage')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Previa do CSV do contador: le o cardapio e devolve o plano, sem gravar nada; POST so porque o arquivo viaja no corpo.',
  })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('codes/import/preview')
  previewImport(
    @CurrentUser() user: JwtPayload,
    @Body() dto: FiscalCodesImportDto,
  ) {
    return this.codes.previewImport(user, dto);
  }

  /*
   * Tudo ou nada, com o recibo HTTP da classe (`fiscal.import-codes`): o duplo
   * clique devolve a mesma resposta. O arquivo repetido com outra chave nao
   * muda nada, porque as linhas iguais ficam `UNCHANGED`.
   */
  @RequirePermissions('settings.manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('codes/import')
  importCodes(
    @CurrentUser() user: JwtPayload,
    @Body() dto: FiscalCodesImportDto,
  ) {
    return this.codes.importCodes(user, dto);
  }
}
