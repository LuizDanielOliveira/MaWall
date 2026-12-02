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
 *
 * F6: "Quando o celular toca" (o ajuste do push da FILIAL) e outra pagina
 * filha da lista, sem endereco proprio: abrir empurra uma entrada marcada
 * `owPushPolicy` no MESMO endereco; o voltar do celular, a seta e o Esc voltam
 * a lista; fechar volta a entrada e fecha a lista em seguida.
 */
import "../alerts.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { OWNER_ALERTS_LIST, partnerStoreLead, type OwnerAlertFilter } from "../../lib/owner-alerts-model";
import { ownerHref } from "../../lib/owner-route";
import { Sheet, type SheetPage } from "../ui/Sheet";
import { useOwner } from "../use-owner";
import { AlertDetail } from "./alerts/AlertDetail";
import { AlertsList } from "./alerts/AlertsList";
import { PushPolicy } from "./alerts/PushPolicy";
import { useAlertContext, useAlertsData } from "./alerts/use-alerts-data";
import { usePushPolicy } from "./alerts/use-push-policy";

type HistoryMark = { owOverlay?: boolean; owAlertFromList?: boolean; owPushPolicy?: boolean } | null;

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

  // "Quando o celular toca" (F6): pagina filha SEM endereco proprio. Abrir
  // empurra uma entrada com a marca `owPushPolicy` (mesmo endereco): o voltar
  // do celular e a seta voltam a lista. O estado segue a marca da entrada.
  const policy = usePushPolicy(open);
  const [policyOpen, setPolicyOpen] = useState(() => Boolean(historyMark()?.owPushPolicy));
  const policyClosingRef = useRef(false);
  const closeDetailRef = useRef(closeDetail);
  useEffect(() => {
    closeDetailRef.current = closeDetail;
  }, [closeDetail]);
  // Sem dependencias de proposito (o mesmo tratador do comeco ao fim; ver o
  // contrato do popstate em `owner-app-wiring-contract.test.mjs`).
  useEffect(() => {
    const sync = () => {
      const onPolicy = Boolean(historyMark()?.owPushPolicy);
      setPolicyOpen(onPolicy);
      if (!onPolicy && policyClosingRef.current) {
        // Fechar a partir da pagina do ajuste: ja voltou a lista, agora fecha.
        policyClosingRef.current = false;
        closeDetailRef.current();
      }
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  // Voltar do ajuste devolve o foco a entrada que o abriu.
  const policyWasOpen = useRef(policyOpen);
  useEffect(() => {
    if (policyWasOpen.current && !policyOpen && open && !closingRef.current) {
      window.setTimeout(() => document.querySelector<HTMLElement>("[data-ow-push-adjust]")?.focus(), 0);
    }
    policyWasOpen.current = policyOpen;
  }, [open, policyOpen]);

  // Folha fechada e reaberta comeca em "Abertos".
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setFilter("open");
      setFocusId(null);
    }
    if (!open) setPolicyOpen(false);
    wasOpen.current = open;
  }, [open]);

  const openPolicy = useCallback(() => {
    window.history.pushState({ owOverlay: true, owPushPolicy: true }, "", window.location.href);
    setPolicyOpen(true);
  }, []);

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
    if (historyMark()?.owPushPolicy) {
      window.history.back();
      return;
    }
    if (detailId) setFocusId(detailId);
    if (historyMark()?.owAlertFromList) window.history.back();
    else go(OWNER_ALERTS_LIST, "replace");
  }, [detailId, go]);

  const close = useCallback(() => {
    if (historyMark()?.owPushPolicy) {
      policyClosingRef.current = true;
      closingRef.current = true;
      setClosing(true);
      window.history.back();
      return;
    }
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
  const detailLead = partnerStoreLead(detailAlert);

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
          onPushPolicy={openPolicy}
          focusId={detailId ? null : focusId}
        />
      ),
    };
    if (!detailId && policyOpen && access.can.stores) {
      return [
        list,
        { key: "avisos-ajuste", title: t("owner.alerts.policy.title"), content: <PushPolicy state={policy} /> },
      ];
    }
    if (!detailId) return [list];
    return [
      list,
      {
        key: `aviso-${detailId}`,
        title: detailAlert?.title ?? t("owner.alerts.detail.title"),
        // Loja do parceiro com o motivo no cartao: texto curto proprio, para o
        // motivo nao aparecer duas vezes. Senao, a `message` do servidor.
        lead: detailLead ? t(`owner.alerts.partner.lead.${detailLead}`) : detailAlert?.message || undefined,
        content: <AlertDetail key={detailId} id={detailId} data={data} />,
      },
    ];
  }, [
    access.can.stores,
    closing,
    data,
    detailAlert,
    detailId,
    detailLead,
    filter,
    focusId,
    lens.brandId,
    lens.label,
    open,
    openFromList,
    openPolicy,
    policy,
    policyOpen,
    t,
  ]);

  return <Sheet pages={pages} onClose={close} onBack={back} />;
}
