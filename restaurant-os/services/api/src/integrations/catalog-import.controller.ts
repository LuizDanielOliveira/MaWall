import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CatalogImportService } from './catalog-import.service';

export class ImportCatalogDto {
  /** O `publicId` da conexao, digitado. Prova que a origem e esta e nao outra. */
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  confirm!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(500)
  reason!: string;

  /** Assinatura devolvida pelo preview: prova O QUE foi confirmado. */
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  planFingerprint!: string;

  /**
   * Praca de producao dos produtos que nascem nesta importacao.
   *
   * Opcional no DTO porque filial sem praca cadastrada nao tem o que escolher;
   * a pertinencia (existe, ativa, DESTA filial) e conferida no servico, que e
   * onde a pergunta pode ser respondida. Ver `ImportCatalogInput`.
   */
  @IsOptional()
  @IsUUID()
  kitchenStationId?: string;
}

/**
 * Espelho do cardapio do parceiro para o nosso.
 *
 * Fora de `IntegrationsController` pelo mesmo motivo da publicacao: aquele
 * controlador exige `settings.manage` na CLASSE e `PermissionGuard` resolve por
 * `getAllAndOverride` — permissao de metodo SUBSTITUI a de classe, entao a
 * exigencia de cardapio cairia em silencio.
 *
 * E a permissao certa aqui e de CARDAPIO, nao de configuracao: importar cria
 * produto, secao e complemento no cardapio da casa, e escreve preco de canal.
 * A conexao e so a origem.
 *
 * Sem `@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')`, e a ausencia e
 * deliberada: aquela trava governa escrita NO PARCEIRO. Importar nao manda um
 * byte para a loja do cliente — todas as escritas sao locais e reversiveis
 * pelo proprio CRUD de cardapio. Amarrar as duas faria a casa que ainda nao
 * habilitou escrita externa ficar sem o unico caminho que ela pode usar hoje.
 */
@RequireTransactionalMutations('catalog-import')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('catalog-import')
export class CatalogImportController {
  constructor(private readonly importer: CatalogImportService) {}

  /**
   * Pre-visualizacao: leitura pura.
   *
   * Exige as duas leituras porque a resposta CRUZA cardapio e integracao — quem
   * so pode ver um dos lados nao deveria receber o cruzamento.
   */
  @Get('connections/:publicId/preview')
  @RequirePermissions('product.view', 'settings.view')
  preview(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.importer.preview(user, publicId);
  }

  /**
   * `@HttpCode(200)`: nada e criado no PARCEIRO, e o que volta e o relatorio do
   * que entrou no cardapio.
   *
   * Sem `@SkipHttpIdempotency`: diferente da publicacao (que chama o provedor
   * direto e por isso escapa do recibo HTTP), esta rota so escreve no nosso
   * banco — o recibo de idempotencia do lote de `RequireTransactionalMutations`
   * e exatamente a protecao certa contra o duplo clique que importaria o
   * cardapio duas vezes.
   */
  @Post('connections/:publicId/import')
  @HttpCode(200)
  @RequirePermissions('menu.manage', 'product.view')
  @UseGuards(StepUpGuard)
  execute(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: ImportCatalogDto,
  ) {
    return this.importer.import(user, publicId, body);
  }
}
