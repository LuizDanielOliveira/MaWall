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
};
