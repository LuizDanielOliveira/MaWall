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
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { ChannelMerchantService, WEEK_DAYS } from './channel-merchant.service';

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
@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('integrations')
@RequireTransactionalMutations('channel-merchant')
export class ChannelMerchantController {
  constructor(private readonly merchant: ChannelMerchantService) {}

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
   */
  @Get('connections/:publicId/merchant/profile')
  @RequirePermissions('settings.view')
  profile(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query('refresh') refresh?: string,
  ) {
    return this.merchant.merchantProfile(user, publicId, {
      refresh: refresh === '1' || refresh === 'true',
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
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'INTEGRATION_WRITES_ENABLED',
    justification:
      'Pausa chama o provedor diretamente e exige intent duravel antes da ativacao.',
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
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'INTEGRATION_WRITES_ENABLED',
    justification:
      'Reabertura chama o provedor diretamente e exige intent duravel antes da ativacao.',
  })
  @RequirePermissions('settings.manage')
  deleteInterruption(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('interruptionId') interruptionId: string,
  ) {
    return this.merchant.deleteInterruption(user, publicId, interruptionId);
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
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'INTEGRATION_WRITES_ENABLED',
    justification:
      'Horario chama o provedor diretamente e exige intent duravel antes da ativacao.',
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
