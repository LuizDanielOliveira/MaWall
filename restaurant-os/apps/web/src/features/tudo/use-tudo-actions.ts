import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  api,
  type DeliveryDispatchResult,
  type DeliveryDto,
  type DeliveryRunCollectBody,
  type DeliveryRunCollectResult,
  type KitchenTicket,
  type PaymentMethod,
  type StorefrontOpeningHours,
} from "../../lib/api";
import { orderAmendApi } from "../../lib/order-amend-client";
import { operatorErrorMessage, serverErrorCode } from "../../lib/operator-error";
import { invalidateDeliveryQueries } from "../../realtime/delivery-query-invalidation";
import { invalidateOperationalQuery } from "../../realtime/operational-query-refresh";
import { tudoDeliveryApi } from "./tudo-client";
import { createTudoCollectKeys } from "./tudo-collect";
import { ticketLane, type TudoCard, type TudoPartner } from "./tudo-model";
import { ensureTudoReadyLocale } from "./tudo-ready-locale";

/*
 * AS ACOES DA TELA DE TUDO (07/11/2026): cada gesto vira as chamadas que as
 * telas de Pedidos, Entregas e KDS ja fazem, na mesma ordem. Nada aqui
 * inventa rota: o lote e a tela repetindo um por um (o servidor nao tem
 * lote), e o resultado de cada item volta para quem pediu.
 *
 * O retorno fica NO ELEMENTO (regra da casa: tela de operacao sem toast).
 * `feedback` guarda, por chave de cartao ou de motoboy, a ultima frase de
 * erro ou o "feito" curto; quem desenha o cartao le daqui.
 */

export type TudoFeedback = { tone: "ok" | "warn" | "error"; text: string; at: number };

/**
 * Erro de um passo composto (ex.: tirou do motoboy, mas nao entrou na fila do
 * outro): a frase ja vem pronta e diz o estado em que o pedido ficou.
 */
class TudoStepError extends Error {
  readonly operatorText: string;
  constructor(operatorText: string) {
    super(operatorText);
    this.operatorText = operatorText;
  }
}

export type BatchFailure = { key: string; name: string; reason: string };
export type BatchResult = { ok: number; failures: BatchFailure[] };

type Translate = (key: string, values?: Record<string, unknown>) => string;

const OK_HOLD_MS = 2_400;
const ERROR_HOLD_MS = 8_000;
/** Aviso que pede uma acao (ex.: entrega sem corrida) fica mais tempo. */
const WARN_HOLD_MS = 30_000;

/** O que a releitura viu: `throttledMs` > 0 quando o servidor respondeu 429 (o teto de leituras). */
export type TudoRefreshResult = { throttledMs: number };

/** As consultas que a releitura dos pedidos toca. */
const ORDER_QUERY_KEYS: ReadonlyArray<readonly string[]> = [["orders"], ["channel-orders"], ["tables"]];
/** O 429 sem Retry-After: o recuo minimo. */
const THROTTLE_FLOOR_MS = 10_000;

/** O 429 que as consultas de pedidos receberam desde `since`: quanto recuar (0 sem 429). */
function throttledSince(queryClient: QueryClient, since: number): number {
  let wait = 0;
  for (const queryKey of ORDER_QUERY_KEYS) {
    for (const query of queryClient.getQueryCache().findAll({ queryKey })) {
      const { error, errorUpdatedAt } = query.state;
      if (!error || errorUpdatedAt < since || (error as { status?: unknown }).status !== 429) continue;
      const seconds = (error as { retryAfterSeconds?: unknown }).retryAfterSeconds;
      wait = Math.max(wait, typeof seconds === "number" && seconds > 0 ? seconds * 1000 : THROTTLE_FLOOR_MS);
    }
  }
  return wait;
}

export function useTudoActions(input: {
  token: string | null;
  branchId: string | null;
  onRefreshOperation?: () => unknown;
}) {
  const { token, branchId, onRefreshOperation } = input;
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const translate: Translate = useCallback(
    (key, values) => String(t(key, values ?? {})),
    [t],
  );
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [feedback, setFeedback] = useState<ReadonlyMap<string, TudoFeedback>>(
    () => new Map(),
  );
  const timers = useRef(new Map<string, number>());
  const tokenOrThrowRef = useRef<() => string>(() => {
    throw new Error("session");
  });
  /*
   * A chave do gesto de recolher vive AQUI, e nao na folha: fechar a folha
   * depois de um resultado incerto e abri-la de novo e o mesmo gesto, com a
   * mesma chave (molde de `run-collect.ts`). A base mostrada (versao e resumo)
   * acompanha a chave: mudou a base, a chave troca -- a mesma chave sobre
   * outra base e o que o servidor recusa como impressao digital diferente.
   */
  const collectKeys = useRef(createTudoCollectKeys());
  const collectBases = useRef(new Map<string, string>());

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
      pending.clear();
    };
  }, []);

  /**
   * A frase no elemento. `holdMs` troca a duracao padrao do tom: o pronto
   * pelo tempo escreve o +5 por 1,4 s + 2,4 s e o resultado do lote por 8 s.
   * Zero (ou menos) vale o padrao do tom: nunca apaga no ciclo seguinte (R2-4).
   */
  const say = useCallback(
    (key: string, tone: TudoFeedback["tone"], text: string, holdMs?: number) => {
      setFeedback((current) => {
        const next = new Map(current);
        next.set(key, { tone, text, at: Date.now() });
        return next;
      });
      const previous = timers.current.get(key);
      if (previous) window.clearTimeout(previous);
      timers.current.set(
        key,
        window.setTimeout(
          () => {
            timers.current.delete(key);
            setFeedback((current) => {
              if (!current.has(key)) return current;
              const next = new Map(current);
              next.delete(key);
              return next;
            });
          },
          holdMs !== undefined && holdMs > 0
            ? holdMs
            : tone === "ok"
              ? OK_HOLD_MS
              : tone === "warn"
                ? WARN_HOLD_MS
                : ERROR_HOLD_MS,
        ),
      );
    },
    [],
  );

  /*
   * O POUSO DO NOVO PEDIDO (troco, falta receber): fica no cartao e no
   * detalhe ate o proximo pouso ou ate o operador abrir esse pedido e sair
   * dele. Sem relogio: o troco nunca some antes de o caixa ver (M4).
   */
  const [landed, setLanded] = useState<string | null>(null);
  const landedRef = useRef<string | null>(null);
  const land = useCallback((key: string, tone: TudoFeedback["tone"], text: string) => {
    const previous = timers.current.get(key);
    if (previous) {
      window.clearTimeout(previous);
      timers.current.delete(key);
    }
    const before = landedRef.current;
    landedRef.current = key;
    setLanded(key);
    setFeedback((current) => {
      const next = new Map(current);
      if (before && before !== key) next.delete(before);
      next.set(key, { tone, text, at: Date.now() });
      return next;
    });
  }, []);
  const clearLanding = useCallback(() => {
    const key = landedRef.current;
    landedRef.current = null;
    setLanded(null);
    if (!key) return;
    setFeedback((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }, []);

  const clearFeedback = useCallback((key: string) => {
    setFeedback((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }, []);

  const mark = useCallback((key: string, on: boolean) => {
    setBusy((current) => {
      if (current.has(key) === on) return current;
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const errorText = useCallback(
    (error: unknown) =>
      error instanceof TudoStepError
        ? error.operatorText
        : operatorErrorMessage(error, translate, translate("tudo.sheet.failedGeneric")),
    [translate],
  );

  /*
   * A ENTREGA COMO O SERVIDOR VE AGORA, lida na hora do toque. A folha mostra
   * o retrato do ultimo evento; entre ele e o toque o motoboy pode ter dado
   * "Entreguei" no portal -- e tirar ou trocar uma entrega ja entregue
   * DESFARIA a entrega (o servidor aceita, para corrigir engano). Relida aqui,
   * a entrega entregue e recusada antes de qualquer escrita, e a versao da
   * troca e a de agora.
   */
  const freshDeliveries = useCallback(
    async (ids: readonly string[]) => {
      const auth = tokenOrThrowRef.current();
      const overview = await queryClient.fetchQuery({
        queryKey: ["delivery", "overview"],
        queryFn: ({ signal }) => api.deliveryOverview(auth, { signal }),
        staleTime: 0,
      });
      return new Map(
        ids.map((id) => [id, overview.deliveries.find((delivery) => delivery.id === id) ?? null]),
      );
    },
    [queryClient],
  );

  /**
   * Rele o que a acao pode ter mudado. O tempo real repete; nada se perde.
   *
   * Os pedidos vao pela releitura operacional, como os eventos do tempo real:
   * a leitura em voo termina e vale UMA depois dela, em vez de cancelar e
   * pedir outra a cada gesto (no pico isso estourava o teto do GET /orders,
   * H5a-1). O 429 que as consultas de pedidos receberem volta em `throttledMs`.
   */
  const refresh = useCallback(
    async (scope: {
      orders?: boolean;
      delivery?: boolean;
      cash?: boolean;
      inbox?: boolean;
    }): Promise<TudoRefreshResult> => {
      const since = Date.now();
      const tasks: Array<Promise<unknown>> = [];
      if (scope.orders) {
        for (const queryKey of ORDER_QUERY_KEYS) {
          tasks.push(invalidateOperationalQuery(queryClient, { queryKey }));
        }
      }
      if (scope.inbox) tasks.push(queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] }));
      if (scope.delivery) tasks.push(invalidateDeliveryQueries(queryClient));
      if (scope.cash) tasks.push(queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }));
      await Promise.allSettled(tasks);
      if (scope.orders && onRefreshOperation) void onRefreshOperation();
      return { throttledMs: scope.orders ? throttledSince(queryClient, since) : 0 };
    },
    [onRefreshOperation, queryClient],
  );

  /** Um gesto num elemento: ocupado enquanto roda, frase no fim. */
  const run = useCallback(
    async (key: string, task: () => Promise<void>, okText?: string): Promise<boolean> => {
      if (!token) return false;
      mark(key, true);
      clearFeedback(key);
      try {
        await task();
        if (okText) say(key, "ok", okText);
        return true;
      } catch (error) {
        say(key, "error", errorText(error));
        return false;
      } finally {
        mark(key, false);
      }
    },
    [clearFeedback, errorText, mark, say, token],
  );

  /** Repete a acao um por um e devolve o resultado de cada item. */
  const runEach = useCallback(
    async <T,>(
      items: readonly T[],
      describe: (item: T) => { key: string; name: string },
      task: (item: T) => Promise<void>,
    ): Promise<BatchResult> => {
      const failures: BatchFailure[] = [];
      let ok = 0;
      for (const item of items) {
        const { key, name } = describe(item);
        mark(key, true);
        try {
          await task(item);
          ok += 1;
        } catch (error) {
          failures.push({ key, name, reason: errorText(error) });
        } finally {
          mark(key, false);
        }
      }
      return { ok, failures };
    },
    [errorText, mark],
  );

  const tokenOrThrow = useCallback(() => {
    if (!token) throw new Error("session");
    return token;
  }, [token]);
  tokenOrThrowRef.current = tokenOrThrow;

  /* ------------------------------ Novos ------------------------------ */

  /*
   * O ACEITE DO LINK DEVOLVE DOIS AVISOS que nao podem se perder (frente A1):
   * `deliveryCreated: false` (o pedido foi para a cozinha SEM corrida de
   * entrega) e `stationNotice` (praca sem estacao ativa). Na Tela de Tudo a
   * campainha nao cobre a tela, entao o aviso fica no cartao do pedido aceito,
   * por mais tempo, ate alguem ler.
   */
  const acceptOne = useCallback(
    async (card: TudoCard) => {
      const auth = tokenOrThrow();
      if (card.ticketId) {
        const accepted = await api.storefront.accept(auth, card.ticketId);
        const notes = [
          accepted.deliveryCreated === false && card.kind === "delivery"
            ? translate("tudo.card.noRun")
            : null,
          accepted.stationNotice ?? null,
        ].filter((note): note is string => Boolean(note));
        if (notes.length > 0) say(`order:${accepted.orderId}`, "warn", notes.join(" "));
      } else if (card.orderId) {
        await api.acceptChannelOrder(auth, card.orderId);
      }
    },
    [say, tokenOrThrow, translate],
  );

  const accept = useCallback(
    async (card: TudoCard) => {
      const done = await run(card.key, () => acceptOne(card));
      if (done) await refresh({ orders: true, inbox: true, delivery: true });
      return done;
    },
    [acceptOne, refresh, run],
  );

  const acceptMany = useCallback(
    async (cards: readonly TudoCard[]) => {
      const result = await runEach(cards, (card) => ({ key: card.key, name: card.name }), acceptOne);
      await refresh({ orders: true, inbox: true, delivery: true });
      return result;
    },
    [acceptOne, refresh, runEach],
  );

  /* ---------------------------- Cozinha ------------------------------ */

  const markTicketReady = useCallback(
    async (card: TudoCard, ticket: KitchenTicket) => {
      const key = `${card.key}:ticket:${ticket.id}`;
      const done = await run(key, async () => {
        const auth = tokenOrThrow();
        if (ticketLane(ticket) === "bar") await api.markBarTicketReady(auth, ticket.id);
        else await api.markKitchenTicketReady(auth, ticket.id);
      });
      if (done) await refresh({ orders: true, delivery: true });
      return done;
    },
    [refresh, run, tokenOrThrow],
  );

  /** Entregar ao cliente / servir: as comandas PRONTAS saem como entregues. */
  const handOff = useCallback(
    async (card: TudoCard) => {
      const done = await run(card.key, async () => {
        const auth = tokenOrThrow();
        const ready = card.tickets.filter((ticket) => ticket.status === "READY");
        for (const ticket of ready) {
          if (ticketLane(ticket) === "bar") await api.deliverBarTicket(auth, ticket.id);
          else await api.deliverKitchenTicket(auth, ticket.id);
        }
      });
      if (done) await refresh({ orders: true });
      return done;
    },
    [refresh, run, tokenOrThrow],
  );

  const notifyIfood = useCallback(
    async (card: TudoCard) => {
      if (!card.orderId) return false;
      const orderId = card.orderId;
      const done = await run(
        card.key,
        async () => {
          await api.notifyChannelOrderReady(tokenOrThrow(), orderId);
        },
        translate("tudo.card.done"),
      );
      if (done) await refresh({ orders: true });
      return done;
    },
    [refresh, run, tokenOrThrow, translate],
  );

  /* ---------------------------- Entregas ----------------------------- */

  /**
   * Despachar: atribui o que ainda nao e do motoboy e, se ele sai agora, da o
   * "Saiu" com o fundo de troco. O "Saiu" leva TODA parada pronta da fila
   * dele -- a folha mostrou essas paradas antes do toque.
   */
  const dispatch = useCallback(
    async (args: {
      courierId: string;
      deliveries: readonly DeliveryDto[];
      leavesNow: boolean;
      changeFundCents: number;
      courierPresent?: boolean;
      /** Uma entrega ja atribuida, para o "Saiu" quando nada novo entrou. */
      anchorDeliveryId?: string | null;
      /**
       * As paradas que a folha MOSTROU saindo. O servidor recusa (sem
       * escrever nada) se, na hora, sairia outra composicao -- uma parada
       * atribuida em outro aparelho nao vai junto sem ninguem ver. `null`
       * quando a tela nao sabe se alguma parada da fila esta pronta.
       */
      expectedStopIds?: readonly string[] | null;
    }): Promise<
      | { kind: "out"; result: DeliveryDispatchResult }
      | { kind: "queued" }
      | { kind: "presence"; anchorDeliveryId: string }
      | { kind: "runActive" }
      | { kind: "changed" }
      | { kind: "failed"; reason: string }
    > => {
      const auth = tokenOrThrow();
      const key = `courier:${args.courierId}`;
      mark(key, true);
      try {
        for (const delivery of args.deliveries) {
          if (delivery.courierId === args.courierId) continue;
          await api.deliveryAssign(auth, delivery.id, args.courierId);
        }
        if (!args.leavesNow) return { kind: "queued" };
        const anchor = args.deliveries[0]?.id ?? args.anchorDeliveryId ?? null;
        if (!anchor) return { kind: "queued" };
        try {
          const result = await tudoDeliveryApi.dispatch(auth, anchor, {
            changeFundCents: args.changeFundCents > 0 ? args.changeFundCents : undefined,
            courierPresent: args.courierPresent ? true : undefined,
            expectedStopIds: args.expectedStopIds ? [...args.expectedStopIds] : undefined,
          });
          return { kind: "out", result };
        } catch (error) {
          const code = serverErrorCode(error);
          if (code === "DELIVERY_COURIER_PRESENCE_REQUIRED") {
            return { kind: "presence", anchorDeliveryId: anchor };
          }
          if (code === "DELIVERY_COURIER_RUN_ACTIVE") return { kind: "runActive" };
          if (code === "DELIVERY_DISPATCH_COMPOSITION_CHANGED") return { kind: "changed" };
          return { kind: "failed", reason: errorText(error) };
        }
      } catch (error) {
        return { kind: "failed", reason: errorText(error) };
      } finally {
        mark(key, false);
        await refresh({ orders: true, delivery: true });
      }
    },
    [errorText, mark, refresh, tokenOrThrow],
  );

  /**
   * Trocar o motoboy. Na fila (ASSIGNED) e a troca explicita do servidor,
   * com motivo e versao. Na rua (DISPATCHED) nao existe troca: o pedido sai
   * do motoboy (com o motivo gravado) e entra na fila do outro.
   */
  /** A entrega como esta agora; recusa a ja entregue e a que sumiu. */
  const liveOrRefuse = useCallback(
    (fresh: ReadonlyMap<string, DeliveryDto | null>, id: string) => {
      const live = fresh.get(id) ?? null;
      if (!live || live.status === "CANCELLED" || live.status === "PENDING") {
        throw new TudoStepError(translate("tudo.sheet.gone"));
      }
      if (live.status === "DELIVERED") {
        throw new TudoStepError(translate("tudo.sheet.alreadyDelivered"));
      }
      return live;
    },
    [translate],
  );

  const swap = useCallback(
    async (args: {
      deliveries: readonly DeliveryDto[];
      toCourierId: string;
      toName: string;
      fromNames: ReadonlyMap<string, string>;
      reason: string;
      names: ReadonlyMap<string, string>;
    }) => {
      const fresh = await freshDeliveries(args.deliveries.map((delivery) => delivery.id));
      const result = await runEach(
        args.deliveries,
        (delivery) => ({
          key: `delivery:${delivery.id}`,
          name: args.names.get(delivery.id) ?? delivery.customerName,
        }),
        async (delivery) => {
          const auth = tokenOrThrow();
          const live = liveOrRefuse(fresh, delivery.id);
          if (live.courierId === args.toCourierId) {
            throw new TudoStepError(translate("tudo.sheet.swap.same", { name: args.toName }));
          }
          if (live.status === "ASSIGNED") {
            await api.deliveryReassign(
              auth,
              live.id,
              { courierId: args.toCourierId, reason: args.reason },
              live.version,
            );
            return;
          }
          // Na rua nao existe troca no servidor: sai do motoboy (com o
          // motivo) e entra na fila do outro. Se so a primeira metade der
          // certo, a frase diz exatamente onde o pedido ficou.
          await tudoDeliveryApi.unassign(auth, live.id, args.reason);
          try {
            await api.deliveryAssign(auth, live.id, args.toCourierId);
          } catch (error) {
            throw new TudoStepError(
              translate("tudo.sheet.swap.halfway", {
                from: args.fromNames.get(live.courierId ?? "") ?? "",
                to: args.toName,
                reason: errorText(error),
              }),
            );
          }
        },
      );
      await refresh({ orders: true, delivery: true });
      return result;
    },
    [errorText, freshDeliveries, liveOrRefuse, refresh, runEach, tokenOrThrow, translate],
  );

  const remove = useCallback(
    async (args: {
      deliveries: readonly DeliveryDto[];
      reason: string;
      names: ReadonlyMap<string, string>;
    }) => {
      const fresh = await freshDeliveries(args.deliveries.map((delivery) => delivery.id));
      const result = await runEach(
        args.deliveries,
        (delivery) => ({
          key: `delivery:${delivery.id}`,
          name: args.names.get(delivery.id) ?? delivery.customerName,
        }),
        async (delivery) => {
          const live = liveOrRefuse(fresh, delivery.id);
          await tudoDeliveryApi.unassign(tokenOrThrow(), live.id, args.reason);
        },
      );
      await refresh({ orders: true, delivery: true });
      return result;
    },
    [freshDeliveries, liveOrRefuse, refresh, runEach, tokenOrThrow],
  );

  /**
   * "Entregue" na porta: forma de pagamento e valor entregue (dinheiro).
   *
   * FECHAR SEM O CODIGO DA PORTA (pedido do dono, 29/11/2026): na Tela de
   * Tudo a entrega que ainda espera o codigo fecha com UM aviso, sem digitar
   * motivo e sem ir a Central de Rotas. O portal do motoboy continua pedindo o
   * codigo; e a Central de Rotas continua pedindo o motivo escrito.
   *
   * `closeWithoutCode` so vale depois de a pessoa ver o aviso. A baixa e
   * tentada PRIMEIRO: se o motoboy acertou o codigo nesse meio tempo, nada e
   * liberado e a trilha nao ganha uma liberacao que nao aconteceu. So com a
   * recusa `DELIVERY_CODE_REQUIRED` a tela libera pela rota de sempre
   * (`/code/waive`, que grava autor, hora e motivo) e baixa de novo. Quem ja
   * liberou ou conferiu antes (`DELIVERY_CODE_NOT_PENDING`) nao e erro: a
   * entrega so segue para a baixa.
   *
   * Devolve `null` quando fechou; senao a frase do erro e se a recusa foi o
   * codigo pendente (a folha troca o erro pelo aviso).
   */
  const settle = useCallback(
    async (
      delivery: DeliveryDto,
      body: { paymentMethod?: PaymentMethod; tenderedCents?: number; proofNote?: string },
      options: { closeWithoutCode?: boolean } = {},
    ): Promise<{ text: string; codeRequired: boolean } | null> => {
      const failure = (error: unknown) => ({
        text: errorText(error),
        codeRequired: serverErrorCode(error) === "DELIVERY_CODE_REQUIRED",
      });
      try {
        const token = tokenOrThrow();
        try {
          await api.deliveryDeliver(token, delivery.id, body);
          return null;
        } catch (error) {
          if (!options.closeWithoutCode || serverErrorCode(error) !== "DELIVERY_CODE_REQUIRED") {
            return failure(error);
          }
        }
        try {
          await api.deliveryCodeWaive(token, delivery.id, translate("tudo.sheet.settle.codeWaiveReason"));
        } catch (error) {
          if (serverErrorCode(error) !== "DELIVERY_CODE_NOT_PENDING") return failure(error);
        }
        await api.deliveryDeliver(token, delivery.id, body);
        return null;
      } catch (error) {
        return failure(error);
      } finally {
        await refresh({ orders: true, delivery: true, cash: true });
      }
    },
    [errorText, refresh, tokenOrThrow, translate],
  );

  const collect = useCallback(
    async (args: {
      runId: string;
      body: DeliveryRunCollectBody;
      version: number;
    }): Promise<{ result: DeliveryRunCollectResult } | { error: unknown }> => {
      const base = `${args.version}:${args.body.summaryVersion}`;
      if (collectBases.current.get(args.runId) !== base) {
        collectKeys.current.settle(args.runId);
        collectBases.current.set(args.runId, base);
      }
      try {
        const result = await api.deliveryRunCollect(tokenOrThrow(), args.runId, args.body, {
          version: args.version,
          idempotencyKey: collectKeys.current.key(args.runId),
        });
        return { result };
      } catch (error) {
        return { error };
      } finally {
        await refresh({ delivery: true, cash: true, orders: true });
      }
    },
    [refresh, tokenOrThrow],
  );

  /** O gesto de recolher FECHOU (sucesso ou recusa definitiva): chave nova. */
  const settleCollect = useCallback((runId: string) => {
    collectKeys.current.settle(runId);
    collectBases.current.delete(runId);
  }, []);

  /* ---------------------------- Cancelar ----------------------------- */

  /*
   * O PARCEIRO EXIGE O MOTIVO DA LISTA DELE (15/11/2026). Sem o codigo, o
   * servidor recusa com `CHANNEL_CANCELLATION_CODE_REQUIRED`, e a frase diz de
   * qual parceiro ("do iFood", "da 99Food"). O texto mora na parte preguicosa
   * `tudoReady`: a frase espera a parte chegar; se ela nao chega, vale o erro
   * de sempre (a frase do servidor ou a generica), nunca chave crua.
   */
  const partnerRefusal = useCallback(
    async (error: unknown, partner: TudoPartner): Promise<unknown> => {
      if (serverErrorCode(error) !== "CHANNEL_CANCELLATION_CODE_REQUIRED") return error;
      try {
        await ensureTudoReadyLocale();
      } catch {
        return error;
      }
      return new TudoStepError(
        translate(`tudoReady.refuse.CHANNEL_CANCELLATION_CODE_REQUIRED.${partner}`),
      );
    },
    [translate],
  );

  /**
   * Cancela (ou recusa) pelo caminho do canal. `code` e o motivo da lista do
   * parceiro (iFood ou 99Food), obrigatorio para recusar e cancelar la: o
   * servidor exige o codigo dos dois. Antes a 99Food em Novos recusava sem a
   * lista e dava 400; e a 99Food aceita caia no `void`, que o servidor recusa.
   */
  const cancelOne = useCallback(
    async (card: TudoCard, reason: string, code: string | null) => {
      const auth = tokenOrThrow();
      const path = card.cancel;
      switch (path.kind) {
        case "linkReject":
          if (card.ticketId) await api.storefront.reject(auth, card.ticketId, reason);
          return;
        case "partnerReject":
        case "partnerCancel":
        case "channelReject": {
          if (!card.orderId) return;
          const body = { reason, ...(code ? { cancellationCode: code } : {}) };
          try {
            if (path.kind === "partnerCancel") await api.cancelChannelOrder(auth, card.orderId, body);
            else await api.rejectChannelOrder(auth, card.orderId, body);
          } catch (error) {
            throw path.kind === "channelReject" ? error : await partnerRefusal(error, path.partner);
          }
          return;
        }
        case "void":
          if (card.orderId) await orderAmendApi.void(auth, card.orderId, { reason });
          return;
        default:
          throw new Error("cancel_path_blocked");
      }
    },
    [partnerRefusal, tokenOrThrow],
  );

  const cancel = useCallback(
    async (cards: readonly TudoCard[], reason: string, code: string | null) => {
      const result = await runEach(
        cards,
        (card) => ({ key: card.key, name: card.name }),
        (card) => cancelOne(card, reason, code),
      );
      await refresh({ orders: true, inbox: true, delivery: true, cash: true });
      return result;
    },
    [cancelOne, refresh, runEach],
  );

  /* ---------------------------- Loja online --------------------------- */

  const pauseStore = useCallback(
    async (minutes: number) =>
      run("store", async () => {
        const snapshot: StorefrontOpeningHours = await api.storefront.pause(
          tokenOrThrow(),
          minutes,
        );
        // A chave dos editores de horario (`openingHoursKey`): o menu da loja
        // e os editores de Configuracoes leem o mesmo retrato.
        queryClient.setQueryData(["storefront-opening-hours", branchId], snapshot);
      }),
    [branchId, queryClient, run, tokenOrThrow],
  );

  return {
    busy,
    feedback,
    say,
    land,
    landed,
    clearLanding,
    clearFeedback,
    errorText,
    accept,
    acceptMany,
    markTicketReady,
    handOff,
    notifyIfood,
    dispatch,
    swap,
    remove,
    settle,
    collect,
    settleCollect,
    cancel,
    pauseStore,
    refresh,
  };
}

export type TudoActions = ReturnType<typeof useTudoActions>;
