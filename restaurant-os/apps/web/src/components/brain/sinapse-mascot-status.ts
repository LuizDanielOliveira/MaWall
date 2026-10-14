import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SinapseMascotStatus } from "./sinapse-mascot-contract";

/*
 * O ESTADO FUNCIONAL DA SINAPSE, compartilhado entre o chat e o icone do menu.
 *
 * O chat publica o que esta fazendo de verdade (parado, lendo o que a pessoa
 * digita, pensando, pesquisando fora, respondendo, feito, erro); o icone do menu so escuta. Sao
 * dois mascotes com o mesmo estado e relogios proprios, nunca duas copias em
 * sincronia.
 *
 * Regras do chat (use-sinapse-motion.ts) valem aqui:
 *   - "success" so depois que o servidor confirma uma acao; resposta comum nao
 *     comemora, clique nao comemora, falha nunca comemora.
 *   - resposta cancelada volta direto ao repouso, sem gesto de erro.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

let current: SinapseMascotStatus = "idle";
const listeners = new Set<() => void>();

export function publishSinapseMascotStatus(next: SinapseMascotStatus): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = (): SinapseMascotStatus => current;
const readOnServer = (): SinapseMascotStatus => "idle";

/** O estado que o chat publicou por ultimo (o icone do menu usa este). */
export function useSinapseMascotStatus(): SinapseMascotStatus {
  return useSyncExternalStore(subscribe, read, readOnServer);
}

type Moment = "responding" | "success" | "error";

/**
 * Lado do chat. `base` e o estado continuo (repouso, lendo, pensando,
 * pesquisando, recebendo frases); os
 * momentos (`mark`) duram um tempo curto e somem sozinhos, ou na hora em que
 * um pedido novo comeca.
 */
export function useSinapseMascotBroadcast(
  base: "idle" | "focused" | "thinking" | "searching" | "responding",
): {
  status: SinapseMascotStatus;
  mark: (moment: Moment, ms: number) => void;
  /** Um pedido novo comecou: o momento anterior acaba agora. */
  reset: () => void;
} {
  const [moment, setMoment] = useState<Moment | null>(null);
  const timer = useRef<number | null>(null);

  const clear = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const mark = useCallback(
    (next: Moment, ms: number) => {
      clear();
      setMoment(next);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setMoment(null);
      }, ms);
    },
    [clear],
  );

  const reset = useCallback(() => {
    clear();
    setMoment(null);
  }, [clear]);

  // Um pedido em andamento vence qualquer momento que ainda estivesse na tela.
  const status: SinapseMascotStatus =
    base === "thinking" || base === "searching" || base === "responding"
      ? base
      : (moment ?? base);

  useEffect(() => {
    publishSinapseMascotStatus(status);
  }, [status]);

  useEffect(
    () => () => {
      clear();
      publishSinapseMascotStatus("idle");
    },
    [clear],
  );

  return { status, mark, reset };
}
