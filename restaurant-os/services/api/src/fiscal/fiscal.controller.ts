import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  FiscalCategoryCodesDto,
  FiscalProductCodesDto,
} from './dto/fiscal-codes.dto';
import {
  CancelFiscalDocumentDto,
  EmailFiscalDocumentDto,
  FiscalRecipientDto,
  RegisterFiscalCompanyDto,
} from './dto/fiscal-activation.dto';
import { FiscalCodesImportDto } from './dto/fiscal-import.dto';
import { FiscalActivationService } from './fiscal-activation.service';
import { FiscalDocumentsService } from './fiscal-documents.service';
import { UpdateFiscalProfileDto } from './dto/fiscal-profile.dto';
import { FiscalCodesService } from './fiscal-codes.service';
import { FiscalProfileService } from './fiscal-profile.service';
import { FiscalReadinessService } from './fiscal-readiness.service';
import { FiscalReportsService } from './fiscal-reports.service';
import { FiscalEmailService } from './fiscal-email.service';
import { FiscalCompanyLookupService } from './fiscal-company-lookup.service';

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
    private readonly activation: FiscalActivationService,
    private readonly documents: FiscalDocumentsService,
    private readonly reports: FiscalReportsService,
    private readonly email: FiscalEmailService,
    private readonly companyLookup: FiscalCompanyLookupService,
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

  @RequirePermissions('settings.manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get('company-lookup/:cnpj')
  lookupCompany(@Param('cnpj') cnpj: string) {
    return this.companyLookup.lookup(cnpj);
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

  // -------------------------------------------------------------------------
  // Ligar a nota (passo F6).
  // -------------------------------------------------------------------------

  /*
   * CADASTRAR A FILIAL NA FOCUS: o certificado, a senha e o CSC vao para a
   * API de empresas e nao ficam aqui. Sem recibo HTTP: o recibo abriria uma
   * transacao em volta de uma chamada de ate 30 s, e a convergencia ja vem do
   * provedor (o CNPJ e unico na conta do MaWall) e do CAS sobre o id gravado;
   * repetir com id gravado atualiza a mesma empresa (PUT), nunca cria outra.
   */
  @RequirePermissions('settings.manage')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Cadastro da empresa na Focus: o CNPJ e unico na conta do provedor e o id volta por CAS sobre o anterior; com id gravado o reenvio e PUT na mesma empresa. Nenhum dinheiro.',
  })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('issuer/company')
  registerCompany(
    @CurrentUser() user: JwtPayload,
    @Body() dto: RegisterFiscalCompanyDto,
  ) {
    return this.activation.registerCompany(user, dto);
  }

  @RequirePermissions('settings.manage')
  @Post('issuance/enable')
  enableIssuance(@CurrentUser() user: JwtPayload) {
    return this.activation.enable(user);
  }

  @RequirePermissions('settings.manage')
  @Post('issuance/disable')
  disableIssuance(@CurrentUser() user: JwtPayload) {
    return this.activation.disable(user);
  }

  // -------------------------------------------------------------------------
  // A nota na tela (passos F4 e F5).
  // -------------------------------------------------------------------------

  @RequirePermissions('bill.view')
  @Get('bills/:billId/document')
  billDocument(
    @CurrentUser() user: JwtPayload,
    @Param('billId', ParseUUIDPipe) billId: string,
  ) {
    return this.documents.forBill(user, billId);
  }

  @RequirePermissions('settings.view')
  @Get('documents')
  listDocuments(@CurrentUser() user: JwtPayload, @Query('day') day?: string) {
    return this.documents.listDay(user, day);
  }

  @RequirePermissions('settings.view')
  @Header('Cache-Control', 'no-store')
  @Get('documents.csv')
  async exportDocuments(
    @CurrentUser() user: JwtPayload,
    @Res() response: Response,
    @Query('day') day?: string,
    @Query('month') month?: string,
  ) {
    if (day !== undefined && month !== undefined) {
      throw new BadRequestException({
        code: 'FISCAL_EXPORT_PERIOD_INVALID',
        message: 'Escolha um dia ou um mes.',
      });
    }
    const csv =
      month !== undefined
        ? await this.reports.monthlyCsv(user, month)
        : await this.documents.dayCsv(user, day);
    response
      .status(200)
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader(
        'Content-Disposition',
        `attachment; filename="${csv.filename}"`,
      )
      .send(csv.content);
  }

  @RequirePermissions('settings.view')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Get('documents.zip')
  async exportXmls(
    @CurrentUser() user: JwtPayload,
    @Res() response: Response,
    @Query('month') month?: string,
  ) {
    const archive = await this.reports.monthlyZip(user, month);
    response
      .status(200)
      .setHeader('Content-Type', 'application/zip')
      .setHeader(
        'Content-Disposition',
        `attachment; filename="${archive.filename}"`,
      )
      .send(archive.content);
  }

  @RequirePermissions('settings.view')
  @Header('Cache-Control', 'no-store')
  @Get('alerts')
  alerts(@CurrentUser() user: JwtPayload) {
    return this.reports.alerts(user);
  }

  @RequirePermissions('bill.view')
  @RequireIdempotency({ scope: 'fiscal.email', execution: 'domain' })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('documents/:documentId/email')
  sendEmail(
    @CurrentUser() user: JwtPayload,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: EmailFiscalDocumentDto,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    return this.email.send(user, documentId, dto.emails, idempotencyKey);
  }

  /*
   * O "CPF NA NOTA" antes de ela sair: so a nota criada ou rejeitada aceita
   * (CAS na situacao), e o recibo HTTP da classe devolve a mesma resposta ao
   * duplo clique.
   */
  @RequirePermissions('bill.payment.register')
  @Put('bills/:billId/recipient')
  recordRecipient(
    @CurrentUser() user: JwtPayload,
    @Param('billId', ParseUUIDPipe) billId: string,
    @Body() dto: FiscalRecipientDto,
  ) {
    return this.documents.recordRecipient(user, billId, dto.taxId);
  }

  /*
   * EMITIR DE NOVO a rejeitada, e CANCELAR a autorizada: os dois falam com a
   * Focus pela tentativa com chave derivada da conta
   * (`nfce-issue:`/`nfce-cancel:<conta>:<n>`, unica no banco, uma viva por
   * conta) e pelo mesmo `ref` da nota, que a Focus trata como o mesmo pedido.
   * O recibo HTTP prenderia a primeira resposta ("a SEFAZ nao respondeu") e a
   * devolveria no clique seguinte, em vez de perguntar de novo.
   */
  @RequirePermissions('bill.payment.reverse')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Emitir de novo a NFC-e rejeitada: a tentativa usa chave derivada da conta (nfce-issue:<conta>:<n>, unica, uma viva por conta) e o mesmo ref da nota na Focus. Nenhum dinheiro.',
  })
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('bills/:billId/reissue')
  reissue(
    @CurrentUser() user: JwtPayload,
    @Param('billId', ParseUUIDPipe) billId: string,
  ) {
    return this.documents.reissue(user, billId);
  }

  @RequirePermissions('bill.payment.reverse')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Cancelar a NFC-e autorizada: a tentativa usa chave derivada da conta (nfce-cancel:<conta>:<n>, unica, uma viva por conta) e o mesmo ref; a nota ja cancelada devolve o mesmo desfecho. Nenhum dinheiro.',
  })
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('documents/:documentId/cancel')
  cancelDocument(
    @CurrentUser() user: JwtPayload,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: CancelFiscalDocumentDto,
  ) {
    return this.documents.cancel(user, documentId, dto.reason);
  }
}
