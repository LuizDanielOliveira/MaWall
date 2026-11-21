/**
 * AS LEITURAS E ESCRITAS DA ABA LOJAS, finas sobre `apiFetch` (o mesmo estilo
 * de `owner-api.ts`): uma funcao por rota, a chave de idempotencia vinda de
 * quem chama, e o executor dos planos de `lib/owner-stores-model.js`.
 *
 * CHAVE DE CONSULTA: nenhum evento do tempo real fala de pausa de loja (o
 * roteador nao tem prefixo para isso). A leitura usa o prefixo `integrations`,
 * o mesmo que o painel invalida depois de pausar, e se renova sozinha: ao
 * abrir a aba, ao voltar para o app, depois de cada escrita e a cada 60 s.
 *
 * Cada passo de um plano manda a SUA chave (`<intencao>.<passo>`): uma nova
 * tentativa da mesma intencao repete as mesmas chaves, e o servidor devolve o
 * que ja fez em vez de fazer de novo.
 */
import { apiFetch } from "../../lib/api";
import {
  readOutcome,
  stepKey,
  stepRequest,
  type OwnerStoreOutcome,
  type OwnerStoreStep,
} from "../../lib/owner-stores-model";
import type { OwnerReadOptions } from "../owner-api";

/** O cartao por conexao de `GET /v1/storefront/stores/overview` (so o que a aba le). */
export type OwnerStoreCard = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: string;
    brandId: string | null;
    brandName: string | null;
  };
  partner: {
    state: "OPEN" | "CLOSED" | "PAUSED" | "UNKNOWN";
    pausedUntil: string | null;
    pauseDescription: string | null;
    reason: string | null;
  };
  publicStore: { pausedUntil: string | null; branchPausedUntil: string | null; live: boolean };
};

/**
 * A marca como o `overview` novo a entrega (onda S4,
 * `storefront-stores.service.ts` `StoreBrand`): todas as da filial, com ou sem
 * conexao, ligadas ou nao. A pausa so vem quando VALE agora (vencida e nula,
 * com o motivo junto).
 */
export type OwnerOverviewBrand = {
  id: string;
  name: string;
  logoUrl: string | null;
  coverUrl: string | null;
  accentColor: string | null;
  isActive: boolean;
  publicPausedUntil: string | null;
  publicPauseReason: string | null;
};

export type OwnerStoresOverview = {
  generatedAt: string;
  branchPausedUntil: string | null;
  stores: OwnerStoreCard[];
  /** Servidor novo. Ausente no antigo: a aba cai na lista da lente, como antes. */
  brands?: OwnerOverviewBrand[];
  /** Servidor novo: a pausa viva SO da loja principal, com o motivo. */
  mainStore?: { pausedUntil: string | null; pauseReason: string | null };
};

type Interruption = { id: string; start: string | null; end: string | null };

export const storesApi = {
  /** `GET /v1/storefront/stores/overview` (`settings.view`, 60 por minuto). */
  overview(brandId: string | null, options?: OwnerReadOptions) {
    return apiFetch<OwnerStoresOverview>("/v1/storefront/stores/overview", {
      query: { brandId: brandId ?? undefined },
      signal: options?.signal,
    });
  },

  /** `GET .../merchant/interruptions` (`settings.view` + capacidade): as pausas vivas. */
  interruptions(publicId: string, options?: OwnerReadOptions) {
    return apiFetch<Interruption[] | { unavailable: true; reason: string }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/merchant/interruptions`,
      { signal: options?.signal },
    );
  },
};

export const storesKeys = {
  overview: (brandId: string | null) =>
    ["integrations", "owner", "stores-overview", brandId ?? "all"] as const,
};

/** A falha de um plano: em qual passo parou e o erro original (403, 409, rede). */
export class StorePlanError extends Error {
  readonly step: number;
  readonly original: unknown;
  constructor(step: number, original: unknown) {
    super(original instanceof Error ? original.message : "falhou");
    this.name = "StorePlanError";
    this.step = step;
    this.original = original;
  }
}

/**
 * Roda os passos EM ORDEM, um por vez (o parceiro tem limite por loja). Para no
 * primeiro erro de rede ou de status (a tentativa seguinte, com a MESMA
 * intencao, recomeca com as mesmas chaves). Resposta 200 com loja que nao
 * fechou nao e erro: vira `failures` no resultado.
 */
export async function runStorePlan(
  steps: readonly OwnerStoreStep[],
  intent: string,
): Promise<OwnerStoreOutcome> {
  const outcome: OwnerStoreOutcome = { failures: [], heldByOther: [] };
  for (const [index, step] of steps.entries()) {
    try {
      if (step.kind === "clearInterruptions") {
        const live = await storesApi.interruptions(step.publicId);
        const now = Date.now();
        const list = Array.isArray(live) ? live : [];
        for (const pause of list) {
          const start = pause.start ? Date.parse(pause.start) : NaN;
          if (Number.isFinite(start) && start > now) continue; // agendada: nao e pausa agora
          await apiFetch<{ removed: boolean }>(
            `${stepRequest(step).path}/${encodeURIComponent(pause.id)}`,
            { method: "DELETE", idempotencyKey: stepKey(intent, index, pause.id) },
          );
        }
        continue;
      }
      const request = stepRequest(step);
      const response = await apiFetch<unknown>(request.path, {
        method: request.method,
        body: request.body,
        idempotencyKey: stepKey(intent, index),
      });
      const partial = readOutcome(step, response);
      outcome.failures.push(...partial.failures);
      outcome.heldByOther.push(...partial.heldByOther);
    } catch (error) {
      throw new StorePlanError(index, error);
    }
  }
  return outcome;
}
