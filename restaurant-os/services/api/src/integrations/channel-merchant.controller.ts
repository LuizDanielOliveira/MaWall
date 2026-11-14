import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import {
  ChannelMerchantService,
  MERCHANT_LIST_MAX_SIZE,
  WEEK_DAYS,
} from './channel-merchant.service';
import { NinetyNineFoodMenuService } from './ninetynine-food-menu.service';

/**
 * Query do cadastro: releitura forcada + PAGINACAO (29/08/2026).
 *
 * O checklist Merchant do iFood pede, letra por letra, "GET
 * /merchants?page=1&size=10 -> maximo 10 lojas". O adapter sempre aceitou
 * page/size, mas ate hoje o servico fixava 1/50 e a rota nao expunha nada:
 * nao havia como demonstrar o criterio sem recompilar a API.
 *
 * DTO e nao `@Query('x')` solto porque o ValidationPipe global roda com
 * `whitelist + forbidNonWhitelisted`: query desconhecida vira 400 explicito
 * em vez de ser ignorada em silencio. Por isso o `refresh`, que ja existia,
 * precisa continuar declarado AQUI — fora do DTO ele passaria a ser recusado.
 */
export class MerchantProfileQueryDto {
  /** "1"/"true" = atravessa o cache de 60s do servico. */
  @IsOptional()
  @IsString()
  refresh?: string;

  /** Pagina da lista de merchants (1-based, como o parceiro conta). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  /**
   * Itens por pagina. O teto vem do servico (`MERCHANT_LIST_MAX_SIZE`) e nao
   * de um literal repetido: `GET /merchants` e o endpoint mais apertado do
   * parceiro (100 req/min), e duas fontes para o mesmo numero e como um dos
   * dois lados afrouxa sozinho.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MERCHANT_LIST_MAX_SIZE)
  size?: number;
}

export class SetMerchantCustomerRequestsDto {
  /** Receber os pedidos de CANCELAMENTO do cliente para a loja decidir. */
  @IsBoolean()
  cancel!: boolean;

  /** Receber os pedidos de REEMBOLSO do cliente para a loja decidir. */
  @IsBoolean()
  refund!: boolean;
}

export class CreateMerchantInterruptionDto {
  /** Motivo OBRIGATORIO: pausa sem motivo e indistinguivel de pane. */
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  description!: string;

  /**
   * A UI manda so a DURACAO; start/end quem monta e o servidor (start=agora).
   * Limites do parceiro: 1 minuto a 7 dias.
   */
  @IsInt()
  @Min(1)
  @Max(10080)
  minutes!: number;
}

export class OpeningHoursShiftDto {
  @IsIn([...WEEK_DAYS])
  dayOfWeek!: string;

  /** "HH:MM:SS" estrito — formato do PUT do parceiro. */
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
  start!: string;

  /** Minutos inteiros; um turno nunca passa de 24h. */
  @IsInt()
  @Min(1)
  @Max(1440)
  duration!: number;
}

export class SaveOpeningHoursDto {
  /**
   * SEMPRE a semana inteira: o PUT do parceiro substitui TUDO e dia omitido
   * = loja fechada naquele dia. O servico revalida sobreposicao na semana.
   */
  @IsArray()
  @ArrayMaxSize(70)
  @ValidateNested({ each: true })
  @Type(() => OpeningHoursShiftDto)
  shifts!: OpeningHoursShiftDto[];

  /**
   * O horario que a TELA leu antes de editar (token de versao). O servico
   * compara com o que esta no parceiro AGORA e recusa a gravacao quando
   * alguem mudou o horario no meio — sem isso, uma aba aberta desde de manha
   * fecha, em silencio, o dia que foi criado pelo Portal do Parceiro depois.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(70)
  @ValidateNested({ each: true })
  @Type(() => OpeningHoursShiftDto)
  baseline?: OpeningHoursShiftDto[];
}

/**
 * Gestao da loja no parceiro (onda 2), por conexao.
 *
 * Fora de `IntegrationsController` de proposito: aquele controlador exige
 * `settings.manage` na CLASSE, e os GETs daqui sao de `settings.view` — o
 * dono ve o status da loja sem precisar da permissao de reconfigurar
 * integracoes. Escrita (pausar, reabrir, horarios) segue `settings.manage`.
 */
@RequireReleaseCapability('IFOOD_MANAGEMENT_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('integrations')
@RequireTransactionalMutations('channel-merchant')
export class ChannelMerchantController {
  constructor(
    private readonly merchant: ChannelMerchantService,
    private readonly ninetyNineFoodMenu: NinetyNineFoodMenuService,
  ) {}

  /**
   * Link de autoatendimento para a loja autorizar o MaWall no parceiro.
   * `settings.manage`: e o passo que liga uma loja real a esta conexao.
   */
  @Get('connections/:publicId/merchant/authorization-url')
  @RequirePermissions('settings.manage')
  authorizationUrl(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.merchant.authorizationUrl(user, publicId);
  }

  /** Previa do cardapio que subiria para a 99Food (sem rede). */
  @Get('connections/:publicId/merchant/menu-upload')
  @RequirePermissions('settings.view')
  menuUploadPreview(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.ninetyNineFoodMenu.preview(user, publicId);
  }

  /** Envia o cardapio INTEIRO a 99Food e grava o vinculo produto <-> item. */
  @Post('connections/:publicId/merchant/menu-upload')
  @HttpCode(202)
  @RequireIdempotency({
    scope: 'channel-merchant.menu-upload',
    execution: 'domain',
  })
  @RequirePermissions('settings.manage')
  menuUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.ninetyNineFoodMenu.upload(user, publicId);
  }

  /** Andamento da tarefa de envio do cardapio. */
  @Get('connections/:publicId/merchant/menu-upload/:taskId')
  @RequirePermissions('settings.view')
  menuUploadTask(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.ninetyNineFoodMenu.task(user, publicId, taskId);
  }

  /**
   * Status por operacao (cache 30s no servico) com validations explicaveis.
   *
   * `?refresh=1` e a releitura FORCADA do operador (botao "Tentar novamente"
   * e o instante seguinte a pausar/reabrir): atravessa o cache em memoria
   * DESTA replica, que pode nem saber da pausa criada em outra. O piso de 30s
   * por conexao mora no servico (a escrita o dispensa apagando o cache) —
   * clique nervoso nao vira martelo no parceiro.
   */
  @Get('connections/:publicId/merchant/status')
  @RequirePermissions('settings.view')
  status(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query('refresh') refresh?: string,
  ) {
    return this.merchant.status(user, publicId, {
      refresh: refresh === '1' || refresh === 'true',
    });
  }

  /**
   * Cadastro do merchant no parceiro (checklist Merchant, item 1): detalhe
   * da loja vinculada + lista do que a credencial enxerga. Leitura pura, cache
   * de 60s no servico; `?refresh=1` atravessa o cache como no status (mesmo
   * piso de 30s). `settings.view` pelo mesmo motivo do status: conferir o
   * cadastro nao e reconfigurar a integracao.
   *
   * `?page=` e `?size=` (29/08/2026) sao o criterio de paginacao do checklist
   * Merchant: `?page=1&size=10` tem que devolver no maximo 10 lojas. Sem
   * parametro, nada muda — pagina 1 com ate 50, como a tela sempre leu.
   */
  @Get('connections/:publicId/merchant/profile')
  @RequirePermissions('settings.view')
  profile(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: MerchantProfileQueryDto,
  ) {
    return this.merchant.merchantProfile(user, publicId, {
      refresh: query.refresh === '1' || query.refresh === 'true',
      page: query.page,
      size: query.size,
    });
  }

  @Get('connections/:publicId/merchant/interruptions')
  @RequirePermissions('settings.view')
  interruptions(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.merchant.listInterruptions(user, publicId);
  }

  /** Pausar a loja AGORA por N minutos; devolve o {id} da pausa criada. */
  @Post('connections/:publicId/merchant/interruptions')
  @HttpCode(201)
  // Era `CANONICAL_DEFAULT_OFF` (500 com INTEGRATION_WRITES_ENABLED ligado).
  // `execution: 'domain'`: a pausa e uma chamada inline ao provedor e nao
  // pode segurar a transacao do recibo esperando a rede.
  @RequireIdempotency({
    scope: 'channel-merchant.create-interruption',
    execution: 'domain',
  })
  @RequirePermissions('settings.manage')
  createInterruption(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: CreateMerchantInterruptionDto,
  ) {
    return this.merchant.createInterruption(user, publicId, {
      description: body.description,
      minutes: body.minutes,
    });
  }

  /** "Reabrir agora": o DELETE no parceiro reabre a loja na hora. */
  @Delete('connections/:publicId/merchant/interruptions/:interruptionId')
  @HttpCode(200)
  // Era `CANONICAL_DEFAULT_OFF`; mesma razao da pausa acima.
  @RequireIdempotency({
    scope: 'channel-merchant.delete-interruption',
    execution: 'domain',
  })
  @RequirePermissions('settings.manage')
  deleteInterruption(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('interruptionId') interruptionId: string,
  ) {
    return this.merchant.deleteInterruption(user, publicId, interruptionId);
  }

  /**
   * Pedidos de cancelamento/reembolso do CLIENTE: a loja decide (ligado) ou o
   * atendimento do parceiro decide (desligado). Hoje so a 99Food.
   */
  @Put('connections/:publicId/merchant/customer-requests')
  @HttpCode(200)
  @RequireIdempotency({
    scope: 'channel-merchant.customer-requests',
    execution: 'domain',
  })
  @RequirePermissions('settings.manage')
  setCustomerRequests(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: SetMerchantCustomerRequestsDto,
  ) {
    return this.merchant.setCustomerRequests(user, publicId, {
      cancel: body.cancel,
      refund: body.refund,
    });
  }

  @Get('connections/:publicId/merchant/opening-hours')
  @RequirePermissions('settings.view')
  openingHours(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.merchant.openingHours(user, publicId);
  }

  /** Substitui a SEMANA INTEIRA de horarios no parceiro (valida antes). */
  @Put('connections/:publicId/merchant/opening-hours')
  @HttpCode(200)
  // Era `CANONICAL_DEFAULT_OFF`; PUT da semana inteira e idempotente por
  // natureza no provedor, e a chamada e inline (sem transacao de recibo).
  @RequireIdempotency({
    scope: 'channel-merchant.save-opening-hours',
    execution: 'domain',
  })
  @RequirePermissions('settings.manage')
  saveOpeningHours(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: SaveOpeningHoursDto,
  ) {
    return this.merchant.saveOpeningHours(user, publicId, {
      shifts: body.shifts,
      baseline: body.baseline ?? null,
    });
  }
}
