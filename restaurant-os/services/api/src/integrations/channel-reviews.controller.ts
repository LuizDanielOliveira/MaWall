import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import {
  ChannelReviewsService,
  REVIEW_ANSWER_MAX_LENGTH,
  REVIEW_ANSWER_MIN_LENGTH,
  REVIEW_LIST_MAX_SIZE,
  REVIEW_LIVE_ANSWER_HARD_MAX,
  REVIEW_LIVE_PAGE_SIZE_MAX,
} from './channel-reviews.service';

/** `?answered=true|false`. Ausente = todas — o filtro e opcional de verdade. */
function toOptionalBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return undefined;
}

function toOptionalInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
}

export class ListChannelReviewsQueryDto {
  @IsOptional()
  @Transform(({ value }) => toOptionalBoolean(value))
  @IsIn([true, false])
  answered?: boolean;

  /** Piso de nota (1..5). Avaliacao sem nota fica de fora quando ha piso. */
  @IsOptional()
  @Transform(({ value }) => toOptionalInt(value))
  @IsInt()
  @Min(1)
  @Max(5)
  minRating?: number;

  @IsOptional()
  @Transform(({ value }) => toOptionalInt(value))
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(({ value }) => toOptionalInt(value))
  @IsInt()
  @Min(1)
  @Max(REVIEW_LIST_MAX_SIZE)
  size?: number;
}

export class AnswerChannelReviewDto {
  @IsString()
  @MinLength(REVIEW_ANSWER_MIN_LENGTH)
  @MaxLength(REVIEW_ANSWER_MAX_LENGTH)
  text!: string;
}

/** Conexao opcional: sem ela vale a conexao iFood ativa mais antiga da filial. */
export class LiveReviewConnectionQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(191)
  connectionId?: string;
}

/**
 * Filtros da consulta AO VIVO, com os nomes e limites do parceiro: `page`
 * minimo 1, `pageSize` 1..50, `dateFrom`/`dateTo` em ISO 8601 (o adapter poe
 * o fuso; a janela de 90 dias e cobrada pelo iFood).
 */
export class LiveReviewsQueryDto extends LiveReviewConnectionQueryDto {
  @IsOptional()
  @IsISO8601()
  dateFrom?: string;

  @IsOptional()
  @IsISO8601()
  dateTo?: string;

  @IsOptional()
  @Transform(({ value }) => toOptionalInt(value))
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(({ value }) => toOptionalInt(value))
  @IsInt()
  @Min(1)
  @Max(REVIEW_LIVE_PAGE_SIZE_MAX)
  pageSize?: number;
}

/**
 * Resposta AO VIVO. Sem `MinLength(10)`/`MaxLength(300)` DE PROPOSITO: a regra
 * do texto e cobrada pelo iFood e a recusa dele volta para a tela — e o que a
 * homologacao confere. So o teto de seguranca fica aqui.
 */
export class LiveAnswerChannelReviewDto {
  @IsString()
  @MaxLength(REVIEW_LIVE_ANSWER_HARD_MAX)
  text!: string;
}

/**
 * Avaliacoes do canal.
 *
 * LEITURA e `report.view`: a nota da loja e leitura de desempenho, e quem
 * acompanha relatorio precisa dela sem ganhar poder de reconfigurar
 * integracao.
 *
 * RESPOSTA exige `report.view` + `settings.manage`: responder em nome da loja
 * e publicacao com o nome do restaurante em cima — e ato de GESTAO, nao de
 * quem so consulta o desempenho.
 */
@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('channel-reviews')
@RequireTransactionalMutations('channel-review')
export class ChannelReviewsController {
  constructor(private readonly reviews: ChannelReviewsService) {}

  /*
   * CONSULTA AO VIVO NO IFOOD — declarada ANTES de `:id/partner` para que
   * `live/...` nunca seja lido como id de avaliacao.
   */

  /** Lista lida AGORA no iFood com page/pageSize/dateFrom/dateTo. */
  @Get('live')
  @RequirePermissions('report.view')
  liveList(
    @CurrentUser() user: JwtPayload,
    @Query() query: LiveReviewsQueryDto,
  ) {
    return this.reviews.liveList(user, {
      connectionId: query.connectionId,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      page: query.page,
      pageSize: query.pageSize,
    });
  }

  /** Requisicoes do modulo Review feitas por esta API (evidencia). */
  @Get('live/request-log')
  @RequirePermissions('report.view')
  requestLog(
    @CurrentUser() user: JwtPayload,
    @Query() query: LiveReviewConnectionQueryDto,
  ) {
    return this.reviews.requestLog(user, query.connectionId);
  }

  /** Uma avaliacao lida AGORA no iFood pelo id DELE. */
  @Get('live/:externalId')
  @RequirePermissions('report.view')
  liveDetail(
    @CurrentUser() user: JwtPayload,
    @Param('externalId') externalId: string,
    @Query() query: LiveReviewConnectionQueryDto,
  ) {
    return this.reviews.liveDetail(user, externalId, query.connectionId);
  }

  /** Responde AGORA no iFood (sincrono): a resposta do parceiro volta na hora. */
  @Post('live/:externalId/answer')
  @HttpCode(200)
  @RequirePermissions('report.view', 'settings.manage')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Resposta publicada direto no iFood, que aceita UMA resposta por avaliacao (a segunda volta 409 e vira ConflictException); o rastro local e um upsert pela chave derivada ANSWER_REVIEW da avaliacao. Repetir converge, nunca publica duas vezes.',
  })
  liveAnswer(
    @CurrentUser() user: JwtPayload,
    @Param('externalId') externalId: string,
    @Query() query: LiveReviewConnectionQueryDto,
    @Body() body: LiveAnswerChannelReviewDto,
  ) {
    return this.reviews.liveAnswer(
      user,
      externalId,
      body.text,
      query.connectionId,
    );
  }

  @Get()
  @RequirePermissions('report.view')
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListChannelReviewsQueryDto,
  ) {
    return this.reviews.list(user, {
      answered: query.answered,
      minRating: query.minRating,
      page: query.page,
      size: query.size,
    });
  }

  /**
   * A avaliacao como o PARCEIRO a ve AGORA (leitura ao vivo, fora do
   * espelho). Mesma permissao da lista: e leitura de desempenho. Quando o
   * parceiro ja mostra resposta e o espelho nao, o servico marca a linha como
   * respondida (texto do parceiro, sem autor local).
   */
  @Get(':id/partner')
  @RequirePermissions('report.view')
  partner(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.reviews.fetchPartnerReview(user, id);
  }

  @Post(':id/answer')
  @HttpCode(200)
  @RequirePermissions('report.view', 'settings.manage')
  answer(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: AnswerChannelReviewDto,
  ) {
    return this.reviews.answer(user, id, body.text);
  }
}
