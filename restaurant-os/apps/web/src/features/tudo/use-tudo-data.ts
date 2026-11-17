import { useCallback, useEffect, useRef, useState } from "react";

/*
 * OS AJUDANTES DE DADOS DA TELA DE TUDO (07/11/2026). As consultas moram em
 * `TudoSection.tsx`, uma `useQuery` por fonte, porque o contrato de cadencia
 * (`ui-01-stale-cadence-contract.test.mjs`) confere, no proprio arquivo da
 * tela, que toda fonte do estado remoto recarrega antes da janela de 60 s.
 *
 * As chaves sao as que o tempo real ja invalida, e as mesmas das telas que ja
 * existem quando o dado e o mesmo:
 *  - pedidos: uma por status ativo (["orders", "tudo", status, desde]);
 *  - fila de aceite: a MESMA chave do StorefrontAlert e de Pedidos;
 *  - caixa de entrada do link: storefront-inbox;
 *  - entregas: ["delivery", "overview"], a mesma do Inicio;
 *  - pausa do link: a mesma chave dos editores de horario;
 *  - gaveta: cash-register-current, a mesma do chip de turno;
 *  - o modo do pronto e a hora do servidor: ["ready-clock"], a mesma do KDS.
 */

/** Janela dos pedidos: 24 h, arredondada a 5 min para a chave nao girar. */
const WINDOW_MS = 24 * 60 * 60 * 1000;
const WINDOW_STEP_MS = 5 * 60 * 1000;
export const TUDO_ORDERS_LIMIT = 60;

/*
 * O TETO DO GET /orders (Integrar, 16/11/2026, X-H5a-1). A tela le os pedidos
 * em 4 consultas (uma por status) e o tempo real invalida as 4 a cada evento
 * de pedido. No pico ("Confirmar os N" a cada lote, 20 prontos em 43 s) eram
 * 100 a 108 leituras por minuto, e o servidor corta em 100 por minuto por
 * pessoa (429): o quadro congelava e quem desse F5 logo depois via "Dados
 * indisponiveis". As 4 consultas passam por um balde: ate 16 leituras de uma
 * vez e 80 por minuto depois disso (no pior minuto, 96). A leitura que nao
 * cabe espera a vez em vez de ir ao servidor; enquanto ela espera a consulta
 * esta "buscando", e os eventos do meio viram UMA leitura depois dela.
 */
export const TUDO_ORDERS_BURST = 16;
export const TUDO_ORDERS_PER_MINUTE = 80;

export type ReadBudget = { take(): Promise<void> };

/**
 * Balde de leituras: `burst` de uma vez, depois `perMinute`, em fila (quem
 * pediu antes sai antes). Com o balde vazio a vez espera `group` leituras e
 * elas saem juntas: as 4 consultas espalhadas (uma a cada ~830 ms) tiravam o
 * pedido que mudou de status das duas paginas no meio, e o cartao (e a folha
 * dele) sumia (Integrar, E-10).
 */
export function createReadBudget(options: {
  burst: number;
  perMinute: number;
  group?: number;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}): ReadBudget {
  const now = options.now ?? (() => Date.now());
  const wait = options.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const msPerRead = 60_000 / options.perMinute;
  const group = Math.max(1, Math.min(options.group ?? 1, options.burst));
  let tokens = options.burst;
  let at = now();
  let queue: Promise<void> = Promise.resolve();
  const refill = () => {
    const current = now();
    tokens = Math.min(options.burst, tokens + (current - at) / msPerRead);
    at = current;
  };
  return {
    take() {
      const turn = queue.then(async () => {
        refill();
        if (tokens < 1) {
          await wait(Math.ceil((group - tokens) * msPerRead));
          refill();
        }
        tokens -= 1;
      });
      queue = turn.catch(() => undefined);
      return turn;
    },
  };
}

/** Um balde por aba: as 4 consultas e toda montagem da tela dividem o mesmo teto. */
export const tudoOrdersBudget = createReadBudget({
  burst: TUDO_ORDERS_BURST,
  perMinute: TUDO_ORDERS_PER_MINUTE,
  group: 4,
});

/**
 * `now` na hora do SERVIDOR (cacada de 16/11/2026, H3a-4): com a data do
 * aparelho, adiantado 25 h a tela ficava vazia e atrasado 50 h mostrava
 * pedidos de mais de 24 h. Quem chama soma a diferenca medida.
 */
export function ordersWindowStart(now: number): string {
  return new Date(Math.floor((now - WINDOW_MS) / WINDOW_STEP_MS) * WINDOW_STEP_MS).toISOString();
}

/** Depois de uma falha passageira, o modo e a hora do servidor voltam a ser lidos nisto. */
export const READY_CLOCK_RETRY_MS = 15_000;

/**
 * O RITMO DE GET /kitchen/ready-clock (cacada de 16/11/2026, H5b-1). Copia de
 * `readyClockRefetchMs` do KDS (`kds/kds-ready-clock-context.ts`), como a
 * espera de 5 s: a Tela de Tudo nao importa o KDS, e um teste confere que as
 * duas respondem igual. Com o tempo real ligado a consulta nao relia nunca, e
 * duas falhas na abertura deixavam a tela no modo "com tela" a sessao inteira.
 * Falha passageira (rede, 408, 429, 5xx) tenta de novo em 15 s; a recusa de
 * verdade (401, 403, 404...) fica no ritmo de sempre.
 */
export function readyClockRefetchMs(
  state: { status: string; error: unknown },
  realtime: boolean,
  idleMs: number,
): number | false {
  if (state.status === "error") {
    const status = (state.error as { status?: unknown } | null)?.status;
    const refused =
      typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
    if (!refused) return READY_CLOCK_RETRY_MS;
  }
  return realtime ? false : idleMs;
}

/** O relogio da tela tica a cada 15 s: o que ela mostra e minuto, nunca segundo. */
const CLOCK_TICK_MS = 15_000;

export type TudoClockState = {
  /** Agora, na hora do SERVIDOR (o aparelho mais a diferenca medida). */
  now: number;
  /**
   * Sobe a cada volta de aba oculta: o que mudou com a aba escondida aparece
   * no lugar, sem deslize (o FLIP compara so dentro da mesma epoca).
   */
  resumeEpoch: number;
  /** Tica agora (o despertador chama isto no instante em que um cartao muda). */
  tick: () => void;
};

/**
 * O RELOGIO DA TELA (pronto pelo tempo, 15/11/2026). O "deve estar pronto" de
 * cada comanda e um instante do SERVIDOR: o aparelho com a hora errada
 * mostraria o grupo cedo ou tarde demais. `offsetMs` e a diferenca medida
 * (`useServerOffset`); sem medida, 0 e o comportamento de antes.
 *
 * Ao voltar de aba oculta, tica na hora e sobe `resumeEpoch`: o navegador
 * segura os timers da aba escondida, e o quadro de 10 min atras nao pode
 * deslizar ate o de agora como se fosse um gesto.
 */
export function useTudoClock(active: boolean, offsetMs = 0): TudoClockState {
  const [state, setState] = useState(() => ({ device: Date.now(), resumeEpoch: 0 }));
  const tick = useCallback(() => {
    setState((current) => ({ device: Date.now(), resumeEpoch: current.resumeEpoch }));
  }, []);
  useEffect(() => {
    if (!active) return undefined;
    tick();
    const timer = window.setInterval(tick, CLOCK_TICK_MS);
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      setState((current) => ({ device: Date.now(), resumeEpoch: current.resumeEpoch + 1 }));
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, tick]);
  const offset = Number.isFinite(offsetMs) ? offsetMs : 0;
  return { now: state.device + offset, resumeEpoch: state.resumeEpoch, tick };
}

/**
 * Relogio de minuto: o que a tela mostra e "ha N min", nunca segundos. A
 * forma curta de `useTudoClock`, para quem so precisa do instante.
 */
export function useMinuteClock(active: boolean, offsetMs = 0): number {
  return useTudoClock(active, offsetMs).now;
}

/** Uma resposta com a hora do servidor e quando o aparelho a recebeu. */
export type ServerTimeSample =
  | {
      /** `serverNow` da resposta (GET /kitchen/ready-clock, GET /orders). */
      serverNow?: string | null;
      /** Hora do APARELHO na chegada (o `dataUpdatedAt` da consulta). */
      receivedAt?: number | null;
    }
  | null
  | undefined;

/**
 * A DIFERENCA SERVIDOR - APARELHO pela resposta mais recente (o ready-clock ou
 * a pagina de pedidos, a que chegou por ultimo). A chegada e o fim da
 * requisicao, nao o meio: o erro fica abaixo da latencia de uma resposta,
 * muito menor que o minuto que a tela mostra. Sem nenhuma amostra valida, 0.
 */
export function serverOffsetOf(samples: readonly ServerTimeSample[]): number {
  return measuredServerOffset(samples) ?? 0;
}

/** A mesma medida, mas `null` quando nenhuma amostra vale (nada foi medido). */
function measuredServerOffset(samples: readonly ServerTimeSample[]): number | null {
  let bestAt = -Infinity;
  let offset: number | null = null;
  for (const sample of samples) {
    if (!sample?.serverNow || typeof sample.receivedAt !== "number") continue;
    const server = Date.parse(sample.serverNow);
    if (!Number.isFinite(server) || !Number.isFinite(sample.receivedAt) || sample.receivedAt <= 0) {
      continue;
    }
    if (sample.receivedAt > bestAt) {
      bestAt = sample.receivedAt;
      offset = server - sample.receivedAt;
    }
  }
  return offset === null ? null : Math.round(offset);
}

/**
 * Abaixo disto a diferenca nova e so latencia de outra resposta: a tela fica
 * com a que tinha e nao redesenha o quadro a cada recarga de 30 s.
 */
const OFFSET_JITTER_MS = 2_000;

/**
 * A diferenca do servidor, estavel: so muda quando a medida muda de verdade.
 * Sem nenhuma amostra valida (os dados provisorios da troca de janela chegam
 * com `dataUpdatedAt` 0), fica a ultima medida: cair para 0 voltaria a chave
 * da janela de 24 h e a tela alternaria entre a hora do aparelho e a do
 * servidor ate a busca nova chegar (PN-1).
 */
export function useServerOffset(samples: readonly ServerTimeSample[]): number {
  const measured = measuredServerOffset(samples);
  const kept = useRef(measured ?? 0);
  if (measured !== null && Math.abs(measured - kept.current) >= OFFSET_JITTER_MS) kept.current = measured;
  return kept.current;
}

/** O despertador nunca dorme mais que isto: acordou cedo, agenda de novo. */
const WAKE_MAX_MS = 30 * 60_000;
/** Acorda um pouco depois do instante, para o relogio ja estar do outro lado. */
const WAKE_SLACK_MS = 50;

/**
 * O DESPERTADOR: chama `onWake` quando chega `at` (hora do SERVIDOR, a mesma
 * de `nextClockChangeAt`). Um `setTimeout` so, refeito a cada mudanca: o
 * cartao muda de selo no instante certo, sem esperar o tique de 15 s.
 */
export function useWakeAt(at: number | null, onWake: () => void, offsetMs = 0): void {
  const wake = useRef(onWake);
  wake.current = onWake;
  useEffect(() => {
    if (at === null || !Number.isFinite(at)) return undefined;
    const offset = Number.isFinite(offsetMs) ? offsetMs : 0;
    const delay = Math.min(WAKE_MAX_MS, Math.max(0, at - (Date.now() + offset)) + WAKE_SLACK_MS);
    const timer = window.setTimeout(() => wake.current(), delay);
    return () => window.clearTimeout(timer);
  }, [at, offsetMs]);
}
