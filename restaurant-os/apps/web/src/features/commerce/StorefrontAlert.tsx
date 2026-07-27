import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, VolumeX } from "lucide-react";
import { api, type PublicOrderTicket } from "../../lib/api";
import {
  holdScreenAwake,
  onAlarmState,
  startAlarm,
  stopAlarm,
  unlockAudio,
} from "./order-alarm";
import "./storefront-alert.css";

type Props = {
  token: string | null;
  /** `order.view` + `order.create`: quem não pode decidir não deve ser acordado. */
  canReview: boolean;
  onOpenInbox: () => void;
};

function money(cents: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
}

/**
 * Aviso de pedido novo, em qualquer tela do sistema.
 *
 * Três decisões que definem o comportamento:
 *
 * 1. NÃO é um modal que trava a tela. O gerente pode estar no meio de um
 *    pagamento ou fechando uma conta, e roubar o foco ali é como se perde
 *    dinheiro de verdade. É uma faixa fixa, acima de tudo, que só sai quando
 *    alguém decide — e enquanto não sai, o som insiste.
 * 2. O som pode estar BLOQUEADO pelo navegador. Quando está, a faixa muda de
 *    aparência e diz isso, com um toque para liberar. Um alarme mudo que
 *    ninguém sabe que está mudo é pior que nenhum alarme.
 * 3. O conteúdo é mínimo: quantidade e valor. Telefone e endereço só na caixa
 *    de entrada, para quem tem permissão — a faixa fica visível para a sala.
 */
export function StorefrontAlert({ token, canReview, onOpenInbox }: Props) {
  const queryClient = useQueryClient();
  const [sound, setSound] = useState({ audible: false, blocked: false });
  const releaseWakeLock = useRef<(() => void) | null>(null);

  const { data } = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token) && canReview,
    refetchInterval: 30_000,
  });

  const pending = data ?? [];
  const count = pending.length;

  useEffect(() => {
    const unsubscribe = onAlarmState(setSound);
    return () => {
      unsubscribe();
    };
  }, []);

  // Qualquer gesto do usuário serve para destravar o áudio, e tentamos a cada
  // um: a permissão não é vitalícia e o navegador não avisa quando cai.
  useEffect(() => {
    const unlock = () => void unlockAudio();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    if (count > 0) {
      startAlarm();
      void holdScreenAwake().then((release) => {
        releaseWakeLock.current = release;
      });
    } else {
      stopAlarm();
      releaseWakeLock.current?.();
      releaseWakeLock.current = null;
    }
    return () => {
      releaseWakeLock.current?.();
      releaseWakeLock.current = null;
    };
  }, [count]);

  // O título da aba é o único canal que alcança quem está em OUTRA aba — e
  // funciona mesmo com o som bloqueado.
  useEffect(() => {
    if (count === 0) return;
    const original = document.title;
    let on = false;
    const timer = setInterval(() => {
      on = !on;
      document.title = on ? `(${count}) PEDIDO NOVO` : original;
    }, 1_000);
    return () => {
      clearInterval(timer);
      document.title = original;
    };
  }, [count]);

  const accept = useMutation({
    mutationFn: (ticketId: string) =>
      api.storefront.accept(token as string, ticketId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const openInbox = useCallback(() => {
    void unlockAudio();
    onOpenInbox();
  }, [onOpenInbox]);

  if (!canReview || count === 0) return null;

  const oldest = pending[0] as PublicOrderTicket;
  const total = pending.reduce(
    (sum: number, ticket: PublicOrderTicket) => sum + ticket.totalCents,
    0,
  );

  return (
    <div
      className={`sfa ${sound.blocked ? "sfa--muted" : ""}`}
      role="alert"
      aria-live="assertive"
    >
      <div className="sfa__icon" aria-hidden="true">
        {sound.blocked ? <VolumeX size={18} /> : <BellRing size={18} />}
      </div>

      <div className="sfa__text">
        <strong className="sfa__title">
          {count === 1
            ? "1 pedido novo pelo link"
            : `${count} pedidos novos pelo link`}
        </strong>
        <span className="sfa__meta">
          {money(total)}
          {sound.blocked
            ? " · o navegador bloqueou o som; toque para liberar"
            : " · aguardando você aceitar ou recusar"}
        </span>
      </div>

      <div className="sfa__actions">
        <button type="button" className="sfa__btn sfa__btn--ghost" onClick={openInbox}>
          Ver pedidos
        </button>
        {count === 1 ? (
          // Um pedido só: aceitar dali evita a viagem até a tela de pedidos no
          // meio do pico. Com vários, a decisão é caso a caso e a faixa não
          // tenta resolver por ninguém.
          <button
            type="button"
            className="sfa__btn sfa__btn--primary"
            disabled={accept.isPending}
            onClick={() => accept.mutate(oldest.id)}
          >
            Aceitar
          </button>
        ) : null}
      </div>
    </div>
  );
}
