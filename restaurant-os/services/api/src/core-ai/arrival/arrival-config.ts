import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AuditLogService } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  COURIER_CAPACITY_UNITS_DEFAULT,
  COURIER_MAX_STOPS_DEFAULT,
  DEFAULT_SNAPSHOT_RULES,
} from './arrival-data.service';
import {
  DEFAULT_PICKUP_SLACK_SEC,
  DEFAULT_SERVICE_SEC,
} from './capacity-evaluator';
import {
  ARRIVAL_MODES,
  SINAPSE_ARRIVAL_MODE_ENV,
  arrivalModeAbove,
  arrivalModeFromEnv,
  arrivalModeCeiling,
  loadArrivalMode,
  resolveArrivalMode,
  type ArrivalMode,
  type ArrivalModeLimit,
  type SinapseArrivalBranchConfigRow,
} from './arrival-mode';
import {
  ArrivalMatrixProvider,
  type MatrixProviderState,
} from './arrival-matrix-provider';

/**
 * AS REGRAS DE ESPERA DA SINAPSE CHEGADA POR FILIAL (Entregas V3 8.3).
 *
 * Eram constantes do codigo; agora sao colunas de `SinapseArrivalBranchConfig`
 * com os MESMOS numeros como padrao. Sem linha, valem os padroes — e a leitura
 * diz `source: 'DEFAULT'`, para ninguem confundir padrao com decisao.
 *
 * Cada regra ENTRA NO CALCULO (roteiro 20.2: nada de formulario que nunca
 * chega ao planejador): espera na loja, atendimento e volta vao para
 * `planRuns`; folga de coleta vai para a dica da cozinha; paralelismo,
 * fallback de preparo e velocidade da estimativa vao para o retrato.
 *
 * AS POLITICAS DE QUALIDADE (8.5, PD9) tambem entram: WARN so anota a corrida
 * (padrao); ENFORCE faz do limite de minutos depois de pronto uma restricao
 * do plano, e SEPARATE faz o mesmo com a carga incompativel.
 */
export const SINAPSE_QUALITY_POLICIES = ['WARN', 'ENFORCE'] as const;
export const SINAPSE_LOAD_POLICIES = ['WARN', 'SEPARATE'] as const;
export type SinapseQualityPolicy = (typeof SINAPSE_QUALITY_POLICIES)[number];
export type SinapseLoadPolicy = (typeof SINAPSE_LOAD_POLICIES)[number];
/** Roteirizador (8.6, PD7): desligado por padrao; MAPBOX exige orcamento. */
export const SINAPSE_MATRIX_PROVIDERS = ['OFF', 'MAPBOX'] as const;
export type SinapseMatrixProviderName =
  (typeof SINAPSE_MATRIX_PROVIDERS)[number];

export interface ArrivalRules {
  waitAtStoreForReadyMaxSec: number;
  serviceSec: number;
  pickupSlackSec: number;
  returnToStore: boolean;
  stationParallelism: number;
  prepFallbackMinutes: number;
  estimateSpeedKmh: number;
  /** Padrao da filial (8.4) para quem nao tem capacidade propria. */
  defaultCapacityUnits: number;
  defaultMaxStops: number;
  /** Limite depois de pronto: avisa (WARN) ou restringe o plano (ENFORCE). */
  qualityLimitPolicy: SinapseQualityPolicy;
  /** Carga incompativel na mesma corrida: avisa (WARN) ou separa (SEPARATE). */
  loadCompatibilityPolicy: SinapseLoadPolicy;
  /** A matriz dirigida do roteirizador (8.6) e o orcamento diario, em elementos. */
  matrixProvider: SinapseMatrixProviderName;
  matrixDailyElementBudget: number;
}

/** Os numeros de antes de 8.3, das mesmas constantes que o nucleo ja usava. */
export const DEFAULT_ARRIVAL_RULES: Readonly<ArrivalRules> = Object.freeze({
  waitAtStoreForReadyMaxSec: 900,
  serviceSec: DEFAULT_SERVICE_SEC,
  pickupSlackSec: DEFAULT_PICKUP_SLACK_SEC,
  returnToStore: true,
  stationParallelism: DEFAULT_SNAPSHOT_RULES.stationParallelism,
  prepFallbackMinutes: DEFAULT_SNAPSHOT_RULES.prepFallbackMinutes,
  estimateSpeedKmh: DEFAULT_SNAPSHOT_RULES.estimateSpeedKmh,
  defaultCapacityUnits: COURIER_CAPACITY_UNITS_DEFAULT,
  defaultMaxStops: COURIER_MAX_STOPS_DEFAULT,
  qualityLimitPolicy: 'WARN',
  loadCompatibilityPolicy: 'WARN',
  matrixProvider: 'OFF',
  matrixDailyElementBudget: 0,
});

/** As faixas: as mesmas CHECKs da migration. */
export const ARRIVAL_RULE_RANGES = Object.freeze({
  waitAtStoreForReadyMaxSec: [0, 3600],
  serviceSec: [30, 1200],
  pickupSlackSec: [0, 900],
  stationParallelism: [1, 20],
  prepFallbackMinutes: [1, 120],
  estimateSpeedKmh: [5, 80],
  defaultCapacityUnits: [1, 50],
  defaultMaxStops: [1, 10],
  matrixDailyElementBudget: [0, 100_000],
} as const);

const RULE_KEYS = Object.keys(DEFAULT_ARRIVAL_RULES) as Array<
  keyof ArrivalRules
>;

export function arrivalRulesOf(
  row: Pick<SinapseArrivalBranchConfigRow, keyof ArrivalRules> | null,
): ArrivalRules {
  if (!row) return { ...DEFAULT_ARRIVAL_RULES };
  return pickRules(row);
}

function pickRules(source: ArrivalRules): ArrivalRules {
  return {
    waitAtStoreForReadyMaxSec: source.waitAtStoreForReadyMaxSec,
    serviceSec: source.serviceSec,
    pickupSlackSec: source.pickupSlackSec,
    returnToStore: source.returnToStore,
    stationParallelism: source.stationParallelism,
    prepFallbackMinutes: source.prepFallbackMinutes,
    estimateSpeedKmh: source.estimateSpeedKmh,
    defaultCapacityUnits: source.defaultCapacityUnits,
    defaultMaxStops: source.defaultMaxStops,
    qualityLimitPolicy: source.qualityLimitPolicy,
    loadCompatibilityPolicy: source.loadCompatibilityPolicy,
    matrixProvider: source.matrixProvider,
    matrixDailyElementBudget: source.matrixDailyElementBudget,
  };
}

/** So as regras que o corpo trouxe (PUT parcial). */
function definedRules(dto: Partial<ArrivalRules>): Partial<ArrivalRules> {
  const out: Partial<ArrivalRules> = {};
  for (const key of RULE_KEYS) {
    if (dto[key] !== undefined) Object.assign(out, { [key]: dto[key] });
  }
  return out;
}

export const SINAPSE_CONFIG_REASON_MIN = 3;
export const SINAPSE_CONFIG_REASON_MAX = 500;
/** Evento realtime depois do commit; o prefixo `delivery.` o leva a sala `delivery.view`. */
export const SINAPSE_CONFIG_CHANGED_EVENT = 'delivery.sinapse.config.changed';
export const SINAPSE_CONFIG_AUDIT_ACTION = 'sinapse.arrival.config.changed';

export class UpdateSinapseArrivalConfigDto {
  @IsOptional()
  @IsIn(ARRIVAL_MODES)
  mode?: ArrivalMode;

  /** Obrigatorio quando `mode` muda: quem liga ou desliga diz por que. */
  @IsOptional()
  @IsString()
  @MaxLength(SINAPSE_CONFIG_REASON_MAX)
  reason?: string;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.waitAtStoreForReadyMaxSec[0])
  @Max(ARRIVAL_RULE_RANGES.waitAtStoreForReadyMaxSec[1])
  waitAtStoreForReadyMaxSec?: number;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.serviceSec[0])
  @Max(ARRIVAL_RULE_RANGES.serviceSec[1])
  serviceSec?: number;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.pickupSlackSec[0])
  @Max(ARRIVAL_RULE_RANGES.pickupSlackSec[1])
  pickupSlackSec?: number;

  @IsOptional()
  @IsBoolean()
  returnToStore?: boolean;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.stationParallelism[0])
  @Max(ARRIVAL_RULE_RANGES.stationParallelism[1])
  stationParallelism?: number;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.prepFallbackMinutes[0])
  @Max(ARRIVAL_RULE_RANGES.prepFallbackMinutes[1])
  prepFallbackMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.estimateSpeedKmh[0])
  @Max(ARRIVAL_RULE_RANGES.estimateSpeedKmh[1])
  estimateSpeedKmh?: number;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.defaultCapacityUnits[0])
  @Max(ARRIVAL_RULE_RANGES.defaultCapacityUnits[1])
  defaultCapacityUnits?: number;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.defaultMaxStops[0])
  @Max(ARRIVAL_RULE_RANGES.defaultMaxStops[1])
  defaultMaxStops?: number;

  @IsOptional()
  @IsIn(SINAPSE_QUALITY_POLICIES)
  qualityLimitPolicy?: SinapseQualityPolicy;

  @IsOptional()
  @IsIn(SINAPSE_LOAD_POLICIES)
  loadCompatibilityPolicy?: SinapseLoadPolicy;

  @IsOptional()
  @IsIn(SINAPSE_MATRIX_PROVIDERS)
  matrixProvider?: SinapseMatrixProviderName;

  @IsOptional()
  @IsInt()
  @Min(ARRIVAL_RULE_RANGES.matrixDailyElementBudget[0])
  @Max(ARRIVAL_RULE_RANGES.matrixDailyElementBudget[1])
  matrixDailyElementBudget?: number;
}

export interface SinapseArrivalConfigDto {
  /** A revisao para o `If-Match`; 0 = nenhuma linha ainda (padroes). */
  revision: number;
  source: 'DEFAULT' | 'BRANCH';
  mode: {
    effective: ArrivalMode;
    limitedBy: ArrivalModeLimit;
    /** As tres camadas, como estao agora. */
    env: ArrivalMode;
    tenantAssist: boolean;
    branch: ArrivalMode;
    /** O maior modo que a filial pode pedir agora. */
    ceiling: ArrivalMode;
    ceilingLimitedBy: 'ENV' | 'TENANT' | null;
  };
  rules: ArrivalRules;
  defaults: ArrivalRules;
  /**
   * O roteirizador agora (8.6): o estado do adaptador, o teto do ambiente,
   * se ha token e o uso do dia da filial (so leitura). `null` quando o
   * adaptador nao esta no modulo.
   */
  matrix: {
    status: MatrixProviderState['status'];
    disabledBy: MatrixProviderState['disabledBy'];
    until: string | null;
    envElementsPerMinute: number;
    tokenConfigured: boolean;
    usedToday: number;
    profile: 'driving';
  } | null;
  updatedAt: string | null;
}

export interface SinapseArrivalConfigUpdateResponse extends SinapseArrivalConfigDto {
  changed: boolean;
}

/** 400 de modo acima do teto: nomeia a camada. */
export const SINAPSE_MODE_ABOVE_CEILING = 'SINAPSE_MODE_ABOVE_CEILING';
/** 412: a revisao do `If-Match` nao e a atual. */
export const SINAPSE_CONFIG_STALE = 'SINAPSE_CONFIG_STALE';
/** 400: MAPBOX sem orcamento diario seria chamada paga sem teto. */
export const SINAPSE_MATRIX_BUDGET_REQUIRED = 'SINAPSE_MATRIX_BUDGET_REQUIRED';

/**
 * `If-Match` da configuracao: ETag forte `"<revisao>"` (ou o numero cru).
 * Ausente e 428; ilegivel e 400. `"0"` = "eu vi os padroes, sem linha".
 */
export function parseConfigIfMatch(raw: string | undefined): number {
  if (!raw) {
    throw new HttpException(
      'Envie If-Match com a revisao atual da configuracao da Sinapse.',
      HttpStatus.PRECONDITION_REQUIRED,
    );
  }
  const match = raw.trim().match(/^(?:"(0|[1-9]\d*)"|(0|[1-9]\d*))$/u);
  const value = Number(match?.[1] ?? match?.[2]);
  if (!match || !Number.isSafeInteger(value)) {
    throw new BadRequestException('If-Match da configuracao invalido.');
  }
  return value;
}

@Injectable()
export class ArrivalConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly matrixProvider?: ArrivalMatrixProvider,
  ) {}

  async read(
    tenantId: string,
    branchId: string,
  ): Promise<SinapseArrivalConfigDto> {
    await this.assertBranch(tenantId, branchId);
    const loaded = await loadArrivalMode(
      this.prisma,
      tenantId,
      branchId,
      this.envRaw(),
    );
    // Com o teto em OFF o carregador nao le o banco; a tela ainda precisa da
    // linha para mostrar o que a filial pediu.
    const row =
      loaded.layers.env === 'OFF'
        ? await this.prisma.sinapseArrivalBranchConfig.findFirst({
            where: { tenantId, branchId },
          })
        : loaded.config;
    const tenantAssist =
      loaded.layers.env === 'OFF'
        ? await this.tenantAssist(tenantId)
        : loaded.layers.tenantAssist;
    return this.toDto(
      row,
      loaded.layers.env,
      tenantAssist,
      await this.matrixState(tenantId, branchId, arrivalRulesOf(row)),
    );
  }

  async update(
    tenantId: string,
    branchId: string,
    expectedRevision: number,
    dto: UpdateSinapseArrivalConfigDto,
    userId: string,
  ): Promise<SinapseArrivalConfigUpdateResponse> {
    await this.assertBranch(tenantId, branchId);
    const env = arrivalModeFromEnv(this.envRaw());
    const result = await this.prisma.$transaction(async (tx) => {
      const lockIdentity = JSON.stringify([
        'sinapse-arrival-config-v1',
        tenantId,
        branchId,
      ]);
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
      );
      const current = await tx.sinapseArrivalBranchConfig.findFirst({
        where: { tenantId, branchId },
      });
      const currentRevision = current?.revision ?? 0;
      if (currentRevision !== expectedRevision) {
        throw new HttpException(
          {
            code: SINAPSE_CONFIG_STALE,
            message:
              'A configuracao da Sinapse mudou desde que voce a abriu. Recarregue e confira antes de salvar.',
            currentRevision,
          },
          HttpStatus.PRECONDITION_FAILED,
        );
      }
      const flag = await tx.tenantFeatureFlagEvent.findFirst({
        where: { tenantId, key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED' },
        orderBy: { revision: 'desc' },
        select: { afterEnabled: true },
      });
      const tenantAssist = flag?.afterEnabled === true;
      const beforeMode: ArrivalMode = current?.mode ?? 'OBSERVE';
      const beforeRules = arrivalRulesOf(current);
      const nextMode: ArrivalMode = dto.mode ?? beforeMode;
      const nextRules: ArrivalRules = {
        ...beforeRules,
        ...definedRules(dto),
      };
      if (
        nextRules.matrixProvider === 'MAPBOX' &&
        nextRules.matrixDailyElementBudget <= 0
      ) {
        throw new BadRequestException({
          code: SINAPSE_MATRIX_BUDGET_REQUIRED,
          message:
            'Ligar o roteirizador exige um orcamento diario de elementos maior que zero.',
        });
      }
      const changedKeys: string[] = [];
      if (nextMode !== beforeMode) changedKeys.push('mode');
      for (const key of RULE_KEYS) {
        if (nextRules[key] !== beforeRules[key]) changedKeys.push(key);
      }
      if (changedKeys.length === 0) {
        return { row: current, tenantAssist, changed: false };
      }
      const reason = dto.reason?.trim() ?? '';
      if (
        changedKeys.includes('mode') &&
        reason.length < SINAPSE_CONFIG_REASON_MIN
      ) {
        throw new BadRequestException(
          `Mudar o modo da Sinapse exige um motivo de ${SINAPSE_CONFIG_REASON_MIN} a ${SINAPSE_CONFIG_REASON_MAX} caracteres.`,
        );
      }
      if (changedKeys.includes('mode')) {
        const { ceiling, limitedBy } = arrivalModeCeiling({
          env,
          tenantAssist,
        });
        // So subir acima do teto e recusado: pedir OBSERVE com o ambiente em
        // OFF e uma preferencia valida para quando o teto voltar.
        if (nextMode === 'ASSIST' && arrivalModeAbove(nextMode, ceiling)) {
          throw new BadRequestException({
            code: SINAPSE_MODE_ABOVE_CEILING,
            message:
              limitedBy === 'ENV'
                ? `O ambiente limita a Sinapse a ${ceiling}. O ASSIST so vale com SINAPSE_ARRIVAL_MODE=ASSIST.`
                : 'O tenant ainda nao liberou o ASSIST da Sinapse (chave SINAPSE_ARRIVAL_ASSIST_ENABLED).',
            ceiling,
            limitedBy,
          });
        }
      }
      const data = { mode: nextMode, ...nextRules, updatedBy: userId };
      let row: SinapseArrivalBranchConfigRow;
      if (current) {
        const updated = await tx.sinapseArrivalBranchConfig.updateMany({
          where: {
            tenantId,
            branchId,
            id: current.id,
            revision: current.revision,
          },
          data: { ...data, revision: { increment: 1 } },
        });
        if (updated.count !== 1) {
          throw new HttpException(
            {
              code: SINAPSE_CONFIG_STALE,
              message:
                'A configuracao da Sinapse mudou durante a gravacao. Recarregue e confira.',
            },
            HttpStatus.PRECONDITION_FAILED,
          );
        }
        row = (await tx.sinapseArrivalBranchConfig.findFirst({
          where: { tenantId, branchId, id: current.id },
        }))!;
      } else {
        row = await tx.sinapseArrivalBranchConfig.create({
          data: { tenantId, branchId, revision: 1, ...data },
        });
      }
      await this.audit.createWithin(tx, {
        tenantId,
        branchId,
        userId,
        action: SINAPSE_CONFIG_AUDIT_ACTION,
        entity: 'SinapseArrivalBranchConfig',
        entityId: row.id,
        before: {
          revision: currentRevision,
          mode: beforeMode,
          ...beforeRules,
        },
        after: {
          revision: row.revision,
          mode: row.mode,
          ...arrivalRulesOf(row),
        },
        metadata: {
          changed: changedKeys,
          ...(reason ? { reason } : {}),
        },
      });
      return { row, tenantAssist, changed: true };
    });
    // So o estado commitado avisa as outras telas. Sem valores no aviso: cada
    // uma rele a propria configuracao.
    if (result.changed && result.row) {
      this.realtime?.emitToBranch(
        tenantId,
        branchId,
        SINAPSE_CONFIG_CHANGED_EVENT,
        { revision: result.row.revision },
      );
    }
    return {
      ...this.toDto(
        result.row,
        env,
        result.tenantAssist,
        await this.matrixState(tenantId, branchId, arrivalRulesOf(result.row)),
      ),
      changed: result.changed,
    };
  }

  /** O roteirizador como a tela o mostra (8.6): so leitura, sem rede. */
  private async matrixState(
    tenantId: string,
    branchId: string,
    rules: ArrivalRules,
  ): Promise<SinapseArrivalConfigDto['matrix']> {
    const provider = this.matrixProvider;
    if (!provider) return null;
    const settings = {
      provider: rules.matrixProvider,
      dailyElementBudget: rules.matrixDailyElementBudget,
    };
    const state = provider.status(tenantId, branchId, settings);
    const usage = await provider.usageToday(tenantId, branchId);
    return {
      status: state.status,
      disabledBy: state.disabledBy,
      until: state.until,
      envElementsPerMinute: provider.perMinuteCeiling(),
      tokenConfigured: provider.tokenConfigured(),
      usedToday: usage.used,
      profile: 'driving',
    };
  }

  private toDto(
    row: SinapseArrivalBranchConfigRow | null,
    env: ArrivalMode,
    tenantAssist: boolean,
    matrix: SinapseArrivalConfigDto['matrix'],
  ): SinapseArrivalConfigDto {
    const branch: ArrivalMode = row?.mode ?? 'OBSERVE';
    const resolved = resolveArrivalMode({
      env,
      tenantAssist,
      branchMode: branch,
    });
    const ceiling = arrivalModeCeiling({ env, tenantAssist });
    return {
      revision: row?.revision ?? 0,
      source: row ? 'BRANCH' : 'DEFAULT',
      mode: {
        effective: resolved.mode,
        limitedBy: resolved.limitedBy,
        env,
        tenantAssist,
        branch,
        ceiling: ceiling.ceiling,
        ceilingLimitedBy: ceiling.limitedBy,
      },
      rules: arrivalRulesOf(row),
      defaults: { ...DEFAULT_ARRIVAL_RULES },
      matrix,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  private async tenantAssist(tenantId: string): Promise<boolean> {
    const flag = await this.prisma.tenantFeatureFlagEvent.findFirst({
      where: { tenantId, key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED' },
      orderBy: { revision: 'desc' },
      select: { afterEnabled: true },
    });
    return flag?.afterEnabled === true;
  }

  private async assertBranch(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId, id: branchId },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('Filial nao encontrada');
  }

  private envRaw(): unknown {
    return this.config.get<string>(SINAPSE_ARRIVAL_MODE_ENV);
  }
}
