import { memo } from "react";
import { useTranslation } from "react-i18next";

/**
 * A LINHA DA CORRIDA (26/09/2026): loja -> p1 -> p2 (-> loja quando a volta
 * esta no ar), em HTML leve — nada de canvas nem de SVG por quadro.
 *
 * TRES ESTADOS POR SEGMENTO, DITOS POR CONTRASTE E PADRAO, nao so por cor:
 * o trecho CONCLUIDO e um traco solido e cheio; a PARADA DA VEZ tem o no
 * preenchido com anel e o segmento que chega a ela tracejado; o RESTANTE e um
 * pontilhado fino em tinta apagada. Quem nao distingue cor ainda le a
 * corrida. `data-state` desce como dado e a folha decide o desenho.
 *
 * Cada no e um BOTAO de 44px (alvo de toque) que seleciona a parada — a
 * mesma selecao do mapa (`selectedId`): clicar no no acende o pino, clicar no
 * pino acende o no (`aria-pressed`). A parada da vez e `leadIndexOf`, a MESMA
 * regra que poe a moto no mapa, para o cartao e o mapa nunca apontarem casas
 * diferentes.
 */
export interface RunLineStop {
  id: string;
  code: string;
  customerName: string;
  /** Concluida fisicamente (`status === "DELIVERED"`). */
  done: boolean;
  /** A parada que a moto faz AGORA. So uma por corrida. */
  lead: boolean;
}

export const RunLine = memo(function RunLine({
  stops,
  returning,
  returned,
  selectedId,
  onSelect,
}: {
  stops: readonly RunLineStop[];
  /** A volta para a loja esta no ar (ultima parada concluida, sem retorno). */
  returning: boolean;
  /** O servidor ja registrou a chegada na loja: o ultimo trecho e concluido. */
  returned: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const total = stops.length;
  const allDone = total > 0 && stops.every((stop) => stop.done);
  const returnState = returned ? "done" : allDone ? "lead" : "next";
  return (
    <ol
      className="rd-runline"
      aria-label={t("delivery.run.line.aria", { count: total })}
    >
      <li className="rd-runline-store" data-state="done">
        <span className="rd-runline-node is-store" aria-hidden="true" />
        <span className="ros-sr-only">{t("delivery.run.line.store")}</span>
      </li>
      {stops.map((stop, index) => {
        const state = stop.done ? "done" : stop.lead ? "lead" : "next";
        const stateLabel = t(
          stop.done
            ? "delivery.run.line.stopDone"
            : stop.lead
              ? "delivery.run.line.stopLead"
              : "delivery.run.line.stopNext",
        );
        return (
          <li key={stop.id} className="rd-runline-stop" data-state={state}>
            <i className="rd-runline-seg" data-state={state} aria-hidden="true" />
            <button
              type="button"
              className="rd-runline-node"
              data-stop-id={stop.id}
              data-state={state}
              aria-pressed={stop.id === selectedId}
              aria-label={`${t("delivery.run.line.stop", {
                index: index + 1,
                total,
                code: stop.code,
                customer: stop.customerName,
              })} · ${stateLabel}`}
              onClick={() => onSelect(stop.id)}
            >
              <b aria-hidden="true">{index + 1}</b>
            </button>
          </li>
        );
      })}
      {returning && (
        <li className="rd-runline-return" data-state={returnState}>
          <i
            className="rd-runline-seg"
            data-state={returnState}
            aria-hidden="true"
          />
          <span className="rd-runline-node is-store" aria-hidden="true" />
          <span className="ros-sr-only">{t("delivery.run.line.returnLeg")}</span>
        </li>
      )}
    </ol>
  );
});
