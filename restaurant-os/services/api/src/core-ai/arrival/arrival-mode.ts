/**
 * O MODO DA SINAPSE CHEGADA — o menor de TRES camadas (Entregas V3 8.3, PD6).
 *
 *  1. TETO DO AMBIENTE: `SINAPSE_ARRIVAL_MODE` (OFF | OBSERVE | ASSIST).
 *     Ausente ou ilegivel vale OBSERVE, o comportamento de antes. OFF e o
 *     interruptor global.
 *  2. CHAVE DO TENANT: `SINAPSE_ARRIVAL_ASSIST_ENABLED` no livro de flags que
 *     ja existe (`TenantFeatureFlagEvent`), padrao `false`. Desligada, o
 *     tenant fica em OBSERVE no maximo.
 *  3. MODO DA FILIAL: `SinapseArrivalBranchConfig.mode`; sem linha, OBSERVE.
 *
 * OFF < OBSERVE < ASSIST, e o efetivo e o minimo. AVISO DE IMPLANTACAO: um
 * ambiente que ja definia `SINAPSE_ARRIVAL_MODE=ASSIST` cai para OBSERVE ate
 * a chave do tenant e o modo da filial serem ligados.
 *
 * Fica fora do `ArrivalService` (puro + um carregador que recebe o cliente)
 * para o `DeliveryService` — que nao pode importar o `CoreAiModule`, ciclo de
 * DI — dizer o modo no instantaneo do mapa com a MESMA regra. Uma leitura por
 * computacao, sem cache: nenhuma instancia fica com o modo velho.
 */
import type { Prisma } from '@prisma/client';

export const ARRIVAL_MODES = ['OFF', 'OBSERVE', 'ASSIST'] as const;
export type ArrivalMode = (typeof ARRIVAL_MODES)[number];
/** Qual camada segura o modo abaixo de ASSIST; `null` = nenhuma (ASSIST). */
export type ArrivalModeLimit = 'ENV' | 'TENANT' | 'BRANCH' | null;

export const SINAPSE_ARRIVAL_MODE_ENV = 'SINAPSE_ARRIVAL_MODE';
export const SINAPSE_ARRIVAL_ASSIST_FLAG = 'SINAPSE_ARRIVAL_ASSIST_ENABLED';

const RANK: Record<ArrivalMode, number> = { OFF: 0, OBSERVE: 1, ASSIST: 2 };

export function isArrivalMode(value: unknown): value is ArrivalMode {
  return (
    typeof value === 'string' &&
    (ARRIVAL_MODES as readonly string[]).includes(value)
  );
}

/** O teto do ambiente. Sem caixa e sem espacos; o resto vale OBSERVE. */
export function arrivalModeFromEnv(raw: unknown): ArrivalMode {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : null;
  return isArrivalMode(value) ? value : 'OBSERVE';
}

export interface ArrivalModeLayers {
  env: ArrivalMode;
  /** A chave do tenant: `true` libera o ASSIST, `false` prende em OBSERVE. */
  tenantAssist: boolean;
  /** O modo pedido pela filial; sem linha, OBSERVE. */
  branchMode: ArrivalMode;
}

export interface ResolvedArrivalMode {
  mode: ArrivalMode;
  limitedBy: ArrivalModeLimit;
}

/**
 * O menor das tres camadas e QUEM o segura abaixo de ASSIST, na ordem
 * ambiente, tenant, filial: `limitedBy` e a primeira camada cujo teto e o
 * proprio modo efetivo. ASSIST efetivo tem `limitedBy: null`.
 */
export function resolveArrivalMode(
  layers: ArrivalModeLayers,
): ResolvedArrivalMode {
  const tenant: ArrivalMode = layers.tenantAssist ? 'ASSIST' : 'OBSERVE';
  const ceilings: Array<[Exclude<ArrivalModeLimit, null>, ArrivalMode]> = [
    ['ENV', layers.env],
    ['TENANT', tenant],
    ['BRANCH', layers.branchMode],
  ];
  let mode: ArrivalMode = 'ASSIST';
  for (const [, ceiling] of ceilings) {
    if (RANK[ceiling] < RANK[mode]) mode = ceiling;
  }
  if (mode === 'ASSIST') return { mode, limitedBy: null };
  const limit = ceilings.find(([, ceiling]) => ceiling === mode);
  return { mode, limitedBy: limit ? limit[0] : null };
}

/**
 * O maior modo que a filial pode PEDIR agora sem ficar acima de um teto:
 * o menor entre o ambiente e o tenant. Pedir acima e 400, nomeando a camada.
 */
export function arrivalModeCeiling(
  layers: Pick<ArrivalModeLayers, 'env' | 'tenantAssist'>,
): { ceiling: ArrivalMode; limitedBy: 'ENV' | 'TENANT' | null } {
  const tenant: ArrivalMode = layers.tenantAssist ? 'ASSIST' : 'OBSERVE';
  if (RANK[layers.env] <= RANK[tenant]) {
    return {
      ceiling: layers.env,
      limitedBy: layers.env === 'ASSIST' ? null : 'ENV',
    };
  }
  return { ceiling: tenant, limitedBy: 'TENANT' };
}

export function arrivalModeAbove(a: ArrivalMode, b: ArrivalMode): boolean {
  return RANK[a] > RANK[b];
}

/** O cliente que o carregador usa: so as duas leituras, escopadas. */
type ModeReader = Pick<
  Prisma.TransactionClient,
  'tenantFeatureFlagEvent' | 'sinapseArrivalBranchConfig'
>;

export type SinapseArrivalBranchConfigRow =
  Prisma.SinapseArrivalBranchConfigGetPayload<object>;

export interface LoadedArrivalMode extends ResolvedArrivalMode {
  layers: ArrivalModeLayers;
  /** A linha da filial; `null` = padroes. */
  config: SinapseArrivalBranchConfigRow | null;
}

/**
 * As tres camadas de uma filial. Com o teto do ambiente em OFF nada e lido:
 * o interruptor global nao depende do banco.
 */
export async function loadArrivalMode(
  prisma: ModeReader,
  tenantId: string,
  branchId: string,
  envRaw: unknown,
): Promise<LoadedArrivalMode> {
  const env = arrivalModeFromEnv(envRaw);
  if (env === 'OFF') {
    const layers = { env, tenantAssist: false, branchMode: 'OBSERVE' as const };
    return { mode: 'OFF', limitedBy: 'ENV', layers, config: null };
  }
  const [flag, config] = await Promise.all([
    prisma.tenantFeatureFlagEvent.findFirst({
      where: { tenantId, key: SINAPSE_ARRIVAL_ASSIST_FLAG },
      orderBy: { revision: 'desc' },
      select: { afterEnabled: true },
    }),
    prisma.sinapseArrivalBranchConfig.findFirst({
      where: { tenantId, branchId },
    }),
  ]);
  const layers: ArrivalModeLayers = {
    env,
    tenantAssist: flag?.afterEnabled === true,
    branchMode: config?.mode ?? 'OBSERVE',
  };
  return { ...resolveArrivalMode(layers), layers, config };
}
