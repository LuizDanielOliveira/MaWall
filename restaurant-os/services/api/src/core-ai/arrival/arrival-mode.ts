/**
 * O MODO DA SINAPSE CHEGADA — puro, sem Nest e sem Prisma.
 *
 * Fica fora do `ArrivalService` para o `DeliveryService` (que nao pode
 * importar o `CoreAiModule`: ciclo de DI, ver `core-ai.module.ts`) dizer o
 * modo no instantaneo do mapa com a MESMA regra que decide a sugestao. A doca
 * so monta o cartao da Sinapse quando o instantaneo diz ASSIST (8.2): em
 * OBSERVE o chunk do cartao nem baixa.
 *
 * Hoje (8.2) o modo vem so do ambiente: `SINAPSE_ARRIVAL_MODE` exatamente
 * `ASSIST` (sem diferenciar caixa e espacos) liga o ASSIST; qualquer outro
 * valor, inclusive ausencia, e OBSERVE. Nunca AUTO.
 */

export type ArrivalMode = 'OBSERVE' | 'ASSIST';

export const SINAPSE_ARRIVAL_MODE_ENV = 'SINAPSE_ARRIVAL_MODE';

export function arrivalModeFromEnv(raw: unknown): ArrivalMode {
  return typeof raw === 'string' && raw.trim().toUpperCase() === 'ASSIST'
    ? 'ASSIST'
    : 'OBSERVE';
}
