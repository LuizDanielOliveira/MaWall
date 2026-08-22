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
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import {
  ChannelReviewsService,
  REVIEW_ANSWER_MAX_LENGTH,
  REVIEW_ANSWER_MIN_LENGTH,
  REVIEW_LIST_MAX_SIZE,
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
