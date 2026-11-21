/**
 * AS LEITURAS E ESCRITAS DA AREA AVISOS do app do dono (onda F2).
 *
 * Mesmas regras de `owner-api.ts`: so `apiFetch` e `import type` de `lib/api`;
 * uma funcao por rota; chave de consulta com prefixo que o tempo real ja
 * renova (`operational-alerts`: todo evento `alert.*` / `operational_alert.*`
 * invalida o prefixo inteiro, entao lista, resolvidos, contexto e nomes se
 * renovam sozinhos); escrita com `Idempotency-Key` da INTENCAO.
 *
 * POR QUE AQUI E NAO EM `owner/api/`: a sonda de celular simula a API com
 * `page.route` num padrao que casa QUALQUER segmento `api` do caminho, e
 * isso tambem pega o modulo `src/owner/api/(arquivo).ts` que o Vite serve: o arquivo volta 404 e o app nao sobe
 * (o sino o importa na casca). Ate a sonda casar so `/api/` na raiz, as
 * funcoes de rede da area moram ao lado da folha.
 *
 * A REGRA DO "ABERTO" mora em `lib/owner-alerts-model.js`: e a lista ATIVA do
 * servidor (`GET /operational-alerts` sem `status` = `OPEN` + `ACKNOWLEDGED`),
 * a mesma que o sino conta e que o filtro "Abertos" mostra.
 */
import {
  apiFetch,
  type OperationalAlert,
  type OperationalAlertContext,
} from "../../../lib/api";
import type { OwnerReadOptions, OwnerWriteOptions } from "../../owner-api";

/** `GET /alerts/push/public-key` (`alert.view`). */
export type PushPublicKey = { configured: boolean; publicKey: string | null };

/** `GET /alerts/push/devices` (`alert.view`): os aparelhos DESTE usuario. */
export type PushDevices = {
  devices: { endpoint: string; deviceLabel: string | null; lastSuccessAt: string | null; createdAt: string }[];
};

export type PushSubscribeBody = { endpoint: string; p256dh: string; auth: string; deviceLabel?: string };

/**
 * O pedaco de `GET /settings/branch` que o ajuste do push le (o servidor
 * devolve a linha inteira de `BranchSettings`). Campo ausente = servidor que
 * nao conhece o ajuste; `pushPolicyFrom` decide.
 */
export type BranchPushSettingsRaw = {
  alertDeliveryMinSeverity?: "INFO" | "WARNING" | "CRITICAL" | null;
  alertQuietHoursStart?: number | null;
  alertQuietHoursEnd?: number | null;
};

/** O corpo do `PATCH /settings/branch` do ajuste: so os campos do push. */
export type PushPolicyBody = {
  alertDeliveryMinSeverity?: "INFO" | "WARNING" | "CRITICAL";
  alertQuietHoursStart?: number | null;
  alertQuietHoursEnd?: number | null;
};

const pickPush = (raw: BranchPushSettingsRaw & Record<string, unknown>): BranchPushSettingsRaw => {
  const out: BranchPushSettingsRaw = {};
  for (const key of ["alertDeliveryMinSeverity", "alertQuietHoursStart", "alertQuietHoursEnd"] as const) {
    if (key in raw) (out as Record<string, unknown>)[key] = raw[key];
  }
  return out;
};

export const alertsApi = {
  /** Os avisos ATIVOS (abertos e assumidos), ja filtrados pelos modulos que a pessoa ve. */
  active(options?: OwnerReadOptions) {
    return apiFetch<OperationalAlert[]>("/operational-alerts", { signal: options?.signal });
  },

  /**
   * Os resolvidos (o servidor devolve ate 200, do mais novo para o mais
   * velho pela criacao); o recorte "de hoje, no fuso da filial" e do modelo.
   */
  resolved(options?: OwnerReadOptions) {
    return apiFetch<OperationalAlert[]>("/operational-alerts", {
      query: { status: "RESOLVED" },
      signal: options?.signal,
    });
  },

  /** `GET /operational-alerts/:id/context` (`alert.view`): o aviso, a causa ainda ativa e os fatos. */
  context(id: string, options?: OwnerReadOptions) {
    return apiFetch<OperationalAlertContext>(
      `/operational-alerts/${encodeURIComponent(id)}/context`,
      { signal: options?.signal },
    );
  },

  /** `GET /operational-alerts/assignable-users` (`alert.manage`): nomes para "Bruna esta cuidando". */
  people(options?: OwnerReadOptions) {
    return apiFetch<{ id: string; name: string }[]>("/operational-alerts/assignable-users", {
      signal: options?.signal,
    });
  },

  pushPublicKey(options?: OwnerReadOptions) {
    return apiFetch<PushPublicKey>("/alerts/push/public-key", { signal: options?.signal });
  },

  pushDevices(options?: OwnerReadOptions) {
    return apiFetch<PushDevices>("/alerts/push/devices", { signal: options?.signal });
  },

  pushSubscribe(body: PushSubscribeBody, options: OwnerWriteOptions) {
    return apiFetch<{ subscribed: boolean; reason?: string }>("/alerts/push/subscribe", {
      method: "POST",
      body,
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  },

  pushUnsubscribe(endpoint: string, options: OwnerWriteOptions) {
    return apiFetch<{ unsubscribed: boolean }>("/alerts/push/unsubscribe", {
      method: "POST",
      body: { endpoint },
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  },

  /**
   * `GET /settings/branch` (`settings.view`): so os tres campos do push saem
   * daqui (o resto da linha da filial nao entra no cache do app).
   */
  async pushPolicy(options?: OwnerReadOptions) {
    const raw = await apiFetch<BranchPushSettingsRaw & Record<string, unknown>>("/settings/branch", {
      signal: options?.signal,
    });
    return pickPush(raw ?? {});
  },

  /**
   * `PATCH /settings/branch` (`settings.manage`): a gravidade minima OU o par
   * do silencio. Vale para a FILIAL inteira. O servidor antigo responde 400 a
   * estes campos (`forbidNonWhitelisted`).
   */
  async savePushPolicy(body: PushPolicyBody, options: OwnerWriteOptions) {
    const raw = await apiFetch<BranchPushSettingsRaw & Record<string, unknown>>("/settings/branch", {
      method: "PATCH",
      body,
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
    return pickPush(raw ?? {});
  },
};

/**
 * As chaves da area. O primeiro item (`operational-alerts`) e o prefixo que
 * o tempo real invalida; `"owner"` separa estas leituras das do painel.
 */
export const alertsKeys = {
  active: () => ["operational-alerts", "owner", "active"] as const,
  resolved: () => ["operational-alerts", "owner", "resolved"] as const,
  context: (id: string) => ["operational-alerts", "owner", "context", id] as const,
  people: () => ["operational-alerts", "owner", "people"] as const,
  /**
   * O ajuste do push mora no prefixo `branch-settings`, que o tempo real
   * invalida em todo `settings.*` (`realtime-query-router.ts`). O painel usa
   * `["branch-settings"]` EXATO com a linha inteira; aqui o dado e outro (so
   * os tres campos), entao a chave e outra: `"owner"` separa.
   */
  pushPolicy: () => ["branch-settings", "owner", "push"] as const,
};
