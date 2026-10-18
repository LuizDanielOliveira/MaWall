import "./substrate.css";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Truck } from "lucide-react";
import { ApiError } from "../../lib/api-error";
import { serverErrorCode } from "../../lib/operator-error";
import "./dispatch-presence.css";

/**
 * A RECUSA DO DESPACHO PELA CORRIDA ANTERIOR, DITA NO CONTROLE DE DESPACHAR
 * (Entregas V3, 5.6, V2-C07).
 *
 * O servidor (5.1) passou a recusar a saida de quem ainda nao voltou:
 *
 *  - 409 `DELIVERY_COURIER_PRESENCE_REQUIRED`: a corrida anterior esta
 *    VOLTANDO e ninguem registrou a presenca. Sem esta tela, o operador so
 *    conseguia despachar a pessoa depois de alguem fazer o Recolher — uma
 *    regressao do fluxo de hoje. Aqui a pergunta e feita onde ele ja esta:
 *    "<Nome> ja voltou para a loja?", com "Confirmar presenca e despachar".
 *  - 409 `DELIVERY_COURIER_RUN_ACTIVE`: a corrida anterior ainda tem parada na
 *    rua. Nao ha o que confirmar — a pessoa NAO esta na loja. A recusa diz
 *    quantas paradas estao abertas e nao oferece atalho nenhum.
 *
 * O QUE O TOQUE FAZ E SO ISSO: reenvia o MESMO despacho (a entrega e a rota
 * que o operador escolheu, `value`) com `courierPresent: true`. E um GESTO
 * NOVO, com chave de idempotencia nova (`apiFetch` sorteia uma por envio): o
 * kernel fecha a impressao digital sobre o corpo, e reusar a chave do envio
 * recusado com o corpo mudado seria `CONFLICT_FINGERPRINT`. Nada e reenviado
 * sozinho, e um duplo clique manda um envio so.
 *
 * A COPIA E HONESTA sobre o que a presenca NAO e: o servidor grava na corrida
 * anterior so que a pessoa esta na loja; nenhum dinheiro e recebido, e o
 * acerto continua no Recolher. A frase diz isso ANTES do toque.
 *
 * NAO E MODAL: toma o lugar do rodape do planejador (o controle que recebeu a
 * recusa), sem cobrir o mapa. O foco vem para o grupo ao aparecer; "Agora
 * nao", "Entendi" e Escape devolvem o foco ao "Despachar" do rodape, que volta
 * ao lugar. Este modulo so e buscado quando a recusa chega (`import()` em
 * RoutesDeliveries.tsx), junto com a parte `deliveryOnDemand` do catalogo.
 */

/** O pedido de despacho, como a Central o manda (`dispatchMut`). */
export type DispatchIntent = {
  id: string;
  routeIndex: number;
  courierPresent?: true;
  /** A composicao que o planejador mostrou (5.6, V2-U05). */
  expectedStopIds?: string[];
};

/** A recusa guardada pela Central: o pedido recusado, o erro e esta tela. */
export type DispatchRefusal = {
  value: DispatchIntent;
  /** A recusa do servidor, como `api.deliveryDispatch` a lancou. */
  error: unknown;
  View: typeof DispatchPresenceConfirm;
};

export type DispatchPresenceConfirmProps = DispatchRefusal & {
  courierName?: string | null;
  /** O despacho (este ou outro) esta em voo. */
  busy: boolean;
  dispatch: (value: DispatchIntent) => void;
  onDismiss: (refusal: null) => void;
};

function openStopsOf(error: unknown): number | null {
  const payload = error instanceof ApiError ? error.payload : null;
  const openStops =
    payload !== null && typeof payload === "object"
      ? (payload as { openStops?: unknown }).openStops
      : null;
  return Array.isArray(openStops) ? openStops.length : null;
}

export function DispatchPresenceConfirm({
  value,
  error,
  courierName,
  busy,
  dispatch,
  onDismiss,
}: DispatchPresenceConfirmProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLElement>(null);
  const labelId = useId();
  const noteId = useId();
  const presence =
    serverErrorCode(error) === "DELIVERY_COURIER_PRESENCE_REQUIRED";
  const openStops = openStopsOf(error);
  const name = courierName?.trim() || t("delivery.dispatchPresence.someone");
  /*
   * UM ENVIO POR GESTO. `disabled` so vale depois do render; dois cliques no
   * mesmo quadro (ou um duplo toque) chegariam antes dele. A trava se abre de
   * novo quando o envio termina sem fechar o planejador (rede caiu, outra
   * recusa): tentar de novo e outro gesto, com outra chave.
   */
  const sentRef = useRef(false);
  useEffect(() => {
    if (!busy) sentRef.current = false;
  }, [busy]);

  // O foco vem para a pergunta ao aparecer, e de novo se a recusa trocar de
  // tipo (a confirmacao correu com outra saida e voltou "ainda na rua"): o
  // botao que tinha o foco pode ter saido da tela.
  useLayoutEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, [presence]);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const planner = root?.closest(".rd-route-planner");
    return () => {
      /*
       * O FOCO VOLTA AO CONTROLE DE ONDE A PERGUNTA SAIU: o "Despachar" do
       * rodape, que remonta no lugar deste grupo. So quando o foco ainda
       * estava aqui (ou em lugar nenhum): trocar a rota no planejador tambem
       * desmonta este grupo, e ai o foco e de quem o operador tocou. Com o
       * planejador fechado (despacho aceito), quem devolve o foco e ele.
       */
      const active = document.activeElement;
      if (active && active !== document.body && !root?.contains(active)) return;
      window.requestAnimationFrame(() => {
        if (!planner?.isConnected) return;
        planner
          .querySelector<HTMLElement>("footer .is-primary")
          ?.focus({ preventScroll: true });
      });
    };
  }, []);

  const dismiss = () => {
    if (!busy) onDismiss(null);
  };

  return (
    <footer
      ref={rootRef}
      className="rd-presence"
      data-refusal={presence ? "presence" : "run-active"}
      role="group"
      tabIndex={-1}
      aria-labelledby={labelId}
      aria-describedby={presence ? noteId : undefined}
      aria-busy={busy}
      onKeyDown={(event) => {
        // Escape desiste da PERGUNTA, nao do planejador: o rodape volta.
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
    >
      {presence ? (
        <p className="rd-presence-text">
          <strong id={labelId}>
            {t("delivery.dispatchPresence.question", { name })}
          </strong>
          <small id={noteId}>{t("delivery.dispatchPresence.note")}</small>
        </p>
      ) : (
        <p className="rd-presence-text" role="status">
          <strong id={labelId}>
            {openStops === null
              ? t("operatorErrors.codes.DELIVERY_COURIER_RUN_ACTIVE")
              : t("delivery.dispatchPresence.runActive", {
                  name,
                  count: openStops,
                })}
          </strong>
        </p>
      )}
      <button type="button" onClick={dismiss} disabled={busy}>
        {presence
          ? t("delivery.dispatchPresence.notNow")
          : t("delivery.dispatchPresence.gotIt")}
      </button>
      {presence && (
        <button
          type="button"
          className="is-primary"
          disabled={busy}
          onClick={() => {
            if (sentRef.current || busy) return;
            sentRef.current = true;
            dispatch({ ...value, courierPresent: true });
          }}
        >
          <Truck size={15} />{" "}
          {busy
            ? t("delivery.planner.dispatching")
            : t("delivery.dispatchPresence.confirm")}
        </button>
      )}
    </footer>
  );
}
