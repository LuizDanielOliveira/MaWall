/**
 * A FOLHA DE AVISOS (onda F2). A casca monta este componente na primeira vez
 * que a rota traz `?aviso=` e o mantem montado (para a folha animar a saida).
 *
 *   ?aviso=todos  -> a lista (alta)
 *   ?aviso=<id>   -> a lista com o detalhe daquele aviso por cima (pagina filha)
 *
 * NAVEGACAO (o voltar do celular tem de fazer o que a seta faz):
 *  - "Ver" na lista EMPURRA `?aviso=<id>` no historico com a marca
 *    `owAlertFromList`: o voltar do celular e a seta da folha voltam a lista.
 *  - Detalhe que chegou por link direto (notificacao) ou pelo "Precisa de
 *    voce" da aba Hoje nao tem a lista atras: a seta TROCA o endereco por
 *    `?aviso=todos` (sem criar entrada) e a lista aparece.
 *  - Fechar (fundo, X, alca, Esc na lista) chama `closeDetail()` da casca. No
 *    detalhe aberto pela lista, volta uma entrada e fecha a lista em seguida
 *    (sem deixar a lista no historico para o proximo voltar).
 *
 * O filtro escolhido mora aqui, fora da pagina: ir ao detalhe e voltar nao o
 * perde.
 */
import "../alerts.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { OWNER_ALERTS_LIST, type OwnerAlertFilter } from "../../lib/owner-alerts-model";
import { ownerHref } from "../../lib/owner-route";
import { Sheet, type SheetPage } from "../ui/Sheet";
import { useOwner } from "../use-owner";
import { AlertDetail } from "./alerts/AlertDetail";
import { AlertsList } from "./alerts/AlertsList";
import { useAlertContext, useAlertsData } from "./alerts/use-alerts-data";

type HistoryMark = { owOverlay?: boolean; owAlertFromList?: boolean } | null;

const historyMark = () => window.history.state as HistoryMark;

/** Avisa a casca (que escuta `popstate`) que o endereco mudou por aqui. */
function announce() {
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
}

export function AlertsHost() {
  const { t } = useTranslation();
  const { access, route, tab, lens, closeDetail } = useOwner();
  const alertId = access.can.alerts ? route.alertId : null;
  const open = alertId !== null;
  const detailId = alertId !== null && alertId !== OWNER_ALERTS_LIST ? alertId : null;

  const data = useAlertsData(open);
  const context = useAlertContext(detailId);
  const [filter, setFilter] = useState<OwnerAlertFilter>("open");
  const [focusId, setFocusId] = useState<string | null>(null);

  // Fechar a partir do detalhe aberto pela lista: volta UMA entrada e, ao
  // chegar na lista, fecha. Enquanto isso a folha ja desce (pages = []).
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  useEffect(() => {
    if (!closingRef.current) return;
    if (alertId === OWNER_ALERTS_LIST) {
      closeDetail();
    } else if (alertId === null) {
      closingRef.current = false;
      setClosing(false);
    }
  }, [alertId, closeDetail]);

  // Folha fechada e reaberta comeca em "Abertos".
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setFilter("open");
      setFocusId(null);
    }
    wasOpen.current = open;
  }, [open]);

  const go = useCallback(
    (next: string, mode: "push" | "replace") => {
      const href = ownerHref({ tab, alertId: next, productId: null }, access.tabs);
      if (mode === "push") {
        window.history.pushState({ owOverlay: true, owAlertFromList: true }, "", href);
      } else {
        const mark = historyMark();
        window.history.replaceState(mark?.owOverlay ? { owOverlay: true } : null, "", href);
      }
      announce();
    },
    [access.tabs, tab],
  );

  const openFromList = useCallback(
    (id: string) => {
      setFocusId(null);
      go(id, "push");
    },
    [go],
  );

  const back = useCallback(() => {
    if (detailId) setFocusId(detailId);
    if (historyMark()?.owAlertFromList) window.history.back();
    else go(OWNER_ALERTS_LIST, "replace");
  }, [detailId, go]);

  const close = useCallback(() => {
    if (detailId && historyMark()?.owAlertFromList) {
      closingRef.current = true;
      setClosing(true);
      window.history.back();
      return;
    }
    closeDetail();
  }, [closeDetail, detailId]);

  const detailAlert = detailId
    ? (data.active.data?.find((alert) => alert.id === detailId) ?? context.data?.alert ?? null)
    : null;

  const pages = useMemo<SheetPage[]>(() => {
    if (!open || closing) return [];
    const list: SheetPage = {
      key: "avisos",
      title: t("owner.alerts.title"),
      lead: lens.brandId !== null ? t("owner.alerts.lensLead", { brand: lens.label }) : undefined,
      tall: true,
      content: (
        <AlertsList
          data={data}
          filter={filter}
          onFilter={setFilter}
          onOpen={openFromList}
          focusId={detailId ? null : focusId}
        />
      ),
    };
    if (!detailId) return [list];
    return [
      list,
      {
        key: `aviso-${detailId}`,
        title: detailAlert?.title ?? t("owner.alerts.detail.title"),
        lead: detailAlert?.message || undefined,
        content: <AlertDetail key={detailId} id={detailId} data={data} />,
      },
    ];
  }, [closing, data, detailAlert, detailId, filter, focusId, lens.brandId, lens.label, open, openFromList, t]);

  return <Sheet pages={pages} onClose={close} onBack={back} />;
}
