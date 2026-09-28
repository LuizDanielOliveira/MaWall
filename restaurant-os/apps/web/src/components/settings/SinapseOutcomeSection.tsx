import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../lib/api";
import {
  OUTCOME_FOLLOWED,
  OUTCOME_WINDOWS,
  READY_BASES,
  bandText,
  matrixSources,
  p80Text,
  summaryPath,
  type OutcomeWindow,
  type SinapseOutcomeSummaryDto,
  type TextRef,
} from "./sinapse-outcome";

/**
 * OS RESULTADOS DA SINAPSE, NAS CONFIGURACOES (Entregas V3 8.8, V3-AI10).
 *
 * Buscada por `import()` so no toque em "Ver os resultados", com a parte
 * `sinapseOutcome` do catalogo. Le `GET /delivery/sinapse/outcomes/summary`
 * (`delivery.view`): so agregados — quantas sugestoes, o que foi feito com
 * elas, o erro da previsao por base e por fonte da matriz, a faixa P80 contada
 * e o que aconteceu com as paradas. Nenhuma linha de pedido, nenhum
 * percentual, nenhuma afirmacao de economia ou de causa.
 */

type Props = { token: string };

export function SinapseOutcomeSection({ token }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const [days, setDays] = useState<OutcomeWindow>(7);
  // O "agora" da tela: fixo enquanto ela esta aberta, para a janela nao
  // mudar de chave (e de pedido) a cada render.
  const [anchor] = useState(() => new Date());
  const query = useQuery({
    queryKey: ["settings", "sinapse-arrival", "outcomes", days],
    queryFn: ({ signal }) =>
      apiFetch<SinapseOutcomeSummaryDto>(summaryPath(days, anchor), {
        token,
        signal,
      }),
  });
  const text = (ref: TextRef) => t(ref.key, ref.params);
  const summary = query.data ?? null;

  return (
    <div className="sinapse-outcome" aria-busy={query.isFetching || undefined}>
      <fieldset>
        <legend>{t("settings.sinapseOutcome.window")}</legend>
        {OUTCOME_WINDOWS.map((window) => (
          <label key={window}>
            <input
              type="radio"
              name={`${id}-window`}
              value={window}
              checked={days === window}
              onChange={() => setDays(window)}
            />
            {t(`settings.sinapseOutcome.windows.${window}`)}
          </label>
        ))}
      </fieldset>

      {query.isError && !summary && (
        <div role="alert">
          <p>{t("settings.sinapseOutcome.loadFailed")}</p>
          <button type="button" onClick={() => void query.refetch()}>
            {t("settings.sinapseOutcome.retry")}
          </button>
        </div>
      )}
      {query.isPending && <p>{t("settings.sinapseOutcome.loading")}</p>}

      {summary && summary.decisions === 0 && (
        <p role="status">{t("settings.sinapseOutcome.empty")}</p>
      )}
      {summary && summary.decisions > 0 && (
        <>
          <p role="status">
            {t("settings.sinapseOutcome.decisions", {
              count: summary.decisions,
              final: summary.final,
              open: summary.open,
            })}
          </p>

          <h4>{t("settings.sinapseOutcome.followedTitle")}</h4>
          <ul data-outcome="followed">
            {OUTCOME_FOLLOWED.map((name) => (
              <li key={name} data-followed={name}>
                {t(`settings.sinapseOutcome.followed.${name}`)}:{" "}
                {summary.followed[name] ?? 0}
              </li>
            ))}
          </ul>

          <h4>{t("settings.sinapseOutcome.errorsTitle")}</h4>
          <p>{t("settings.sinapseOutcome.errorsNote")}</p>
          <ul data-outcome="errors">
            {READY_BASES.map((basis) => (
              <li key={basis} data-ready={basis}>
                {t("settings.sinapseOutcome.ready", {
                  basis: t(`settings.sinapseOutcome.basis.${basis}`),
                })}
                : {text(bandText(summary.readyErrorByBasis[basis]))}
              </li>
            ))}
            {matrixSources(summary).map(({ source, band }, index) => (
              <li key={`${source}-${index}`} data-arrive={source}>
                {t("settings.sinapseOutcome.arrive", {
                  source: t(`settings.sinapseOutcome.sources.${source}`),
                })}
                : {text(bandText(band))}
              </li>
            ))}
            <li data-depart="">
              {t("settings.sinapseOutcome.depart")}:{" "}
              {text(bandText(summary.departError))}
            </li>
          </ul>

          <h4>{t("settings.sinapseOutcome.p80Title")}</h4>
          <p data-outcome="p80">{text(p80Text(summary.p80))}</p>

          <h4>{t("settings.sinapseOutcome.stopsTitle")}</h4>
          <ul data-outcome="stops">
            <li>
              {t("settings.sinapseOutcome.stops.total", {
                count: summary.stops.total,
              })}
            </li>
            <li>
              {t("settings.sinapseOutcome.stops.delivered", {
                count: summary.stops.deliveredWithPhysicalTime,
              })}
            </li>
            <li>
              {t("settings.sinapseOutcome.stops.unknown", {
                count: summary.stops.physicalTimeUnknown,
              })}
            </li>
            <li>
              {t("settings.sinapseOutcome.stops.cancelled", {
                count: summary.stops.cancelled,
              })}
            </li>
            <li>
              {t("settings.sinapseOutcome.stops.notDispatched", {
                count: summary.stops.notDispatched,
              })}
            </li>
          </ul>
          {summary.truncated && <p>{t("settings.sinapseOutcome.truncated")}</p>}
        </>
      )}
      <p>{t("settings.sinapseOutcome.disclaimer")}</p>
    </div>
  );
}
