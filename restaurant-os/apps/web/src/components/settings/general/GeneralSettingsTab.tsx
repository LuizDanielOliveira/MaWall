import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../../../lib/api";
import {
  aggregateRemoteDataSources,
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  oldestRemoteUpdate,
  type RemoteDataState,
} from "../../../lib/remote-data-state";
import type { SettingsEditSession } from "../../../lib/settings-draft-session";
import { useOnlineStatus } from "../../remote-data/use-online-status";
import { useBranchSettingsEngine } from "../kit/branch-settings-engine";
import { KitShell } from "../kit/KitShell";
import type { KitRemote, KitSaveState, KitTabDef } from "../kit/kit-types";
import {
  GeneralMobileHero,
  GeneralPreview,
  GeneralSummary,
} from "./GeneralBoards";
import { GeneralContext, type GeneralTabContext } from "./general-context";
import { generalTabDef } from "./general-registry";
import { useGeneralPanelValue } from "./general-values";
import {
  deviceTimeZone,
  msToNextMinute,
  originState,
  type GeneralFields,
  type Regional,
} from "./general-model";
import "./general.css";

/*
 * CONFIGURACOES › GERAL no desenho da Loja publica (campanha config-abas,
 * aba 01, 06/10/2026). Desenho em `auditoria/config-abas/01-geral/spec.md`.
 *
 * A pergunta do dono: "a base da filial esta certa? Que horas sao aqui, em
 * que moeda eu cobro, em que idioma a equipe le — e de onde saem as
 * entregas". O Inicio responde sem clique; cada cartao abre UM painel.
 *
 * Quem ve o que (igual ao formulario de antes, `SettingsCenter.panelAllowed`):
 *  - `settings.view` ve fuso, moeda e idioma; `settings.manage` altera;
 *  - `delivery.view` ou `delivery.config.manage` ve as entregas;
 *    `delivery.config.manage` altera;
 *  - quem so tem entregas nao ve fuso/moeda/idioma: a aba abre em Entregas.
 *
 * E um chunk proprio (`import()` em `SettingsCenter`): a rota de
 * Configuracoes o monta sem clique quando esta aba e a aberta, e o
 * `check-web-bundle-budget` o cobra da rota.
 */

/**
 * O relogio da aba: muda na virada do minuto, e so nela. Nada redesenha com a
 * tela parada (regra do Mac Intel do dono: 1 quadro por segundo no maximo).
 */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(
      () => setNow(new Date()),
      msToNextMinute(now),
    );
    return () => window.clearTimeout(timer);
  }, [now]);
  return now;
}

export type GeneralSettingsTabProps = {
  token: string;
  /** Os campos do grupo "general" (SettingsCenter ja le settings.config). */
  fields: GeneralFields;
  canView: boolean;
  canManage: boolean;
  canReachDelivery: boolean;
  canManageDelivery: boolean;
  onSessionChange: Dispatch<SetStateAction<SettingsEditSession | null>>;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
  /** Os botoes das secoes de Configuracoes, para a migalha. */
  settingsNav?: ReactNode;
  /** Ha rascunho nao salvo em OUTRA secao de Configuracoes. */
  draftElsewhere: boolean;
  /**
   * A identidade da sessao (a mesma do rascunho de Configuracoes). Toda
   * gravacao desta aba troca a regiao da filial e remonta o app: e por ela
   * que a aba volta ao mesmo painel, com o "Salvo as HH:MM" e o foco.
   */
  sessionScope?: string | null;
  /** A edicao de endereco/faixas vive nos paineis e se perde ao desmontar. */
  onLocalDraftChange?: (dirty: boolean) => void;
};

// A leitura de `/settings/branch` so alimenta o Inicio e os tres paineis de
// regiao; Entregas tem as suas leituras (e os seus estados) no cartao.
const REMOTE_AREAS = ["inicio"] as const;
const REMOTE_PANELS = ["fuso", "moeda", "idioma"] as const;

export default function GeneralSettingsTab(props: GeneralSettingsTabProps) {
  const { t } = useTranslation();
  const {
    token,
    canView,
    canManage,
    canReachDelivery,
    canManageDelivery,
    onLocalDraftChange,
    onRemoteStateChange,
  } = props;
  const online = useOnlineStatus();
  const engine = useBranchSettingsEngine({
    token,
    canView,
    canManage,
    onSessionChange: props.onSessionChange,
    sessionScope: props.sessionScope,
    tab: "general",
    surface: "settings-general",
  });
  const now = useMinuteClock();
  const [device] = useState(deviceTimeZone);
  const [pending, setPendingState] = useState<Partial<Regional> | null>(null);
  const setPending = useCallback(
    (patch: Partial<Regional> | null) => setPendingState(patch),
    [],
  );
  const [dirtyParts, setDirtyParts] = useState({ saida: false, faixas: false });
  const setDeliveryDirty = useCallback(
    (part: "saida" | "faixas", dirty: boolean) =>
      setDirtyParts((current) =>
        current[part] === dirty ? current : { ...current, [part]: dirty },
      ),
    [],
  );

  // As mesmas chaves do cartao de entregas: uma leitura so, no cache.
  const location = useQuery({
    queryKey: ["delivery", "location"],
    queryFn: () => api.deliveryLocation(token),
    enabled: canReachDelivery && Boolean(token),
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const config = useQuery({
    queryKey: ["delivery", "config"],
    queryFn: () => api.deliveryConfig(token),
    enabled: canReachDelivery && Boolean(token),
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const deliveryState = deriveRemoteDataState({
    signals: [location, config],
    hasData: location.data !== undefined && config.data !== undefined,
    isEmpty: false,
    online,
    staleAfterMs: 5 * 60_000,
  });
  const deliveryUpdatedAt = oldestRemoteUpdate([location, config]);
  const locationRefetch = location.refetch;
  const configRefetch = config.refetch;
  const retryDelivery = useCallback(
    () => Promise.all([locationRefetch(), configRefetch()]),
    [locationRefetch, configRefetch],
  );
  const remote = useMemo<KitRemote | null>(
    () =>
      canView
        ? { ...engine.remote, areas: REMOTE_AREAS, panels: REMOTE_PANELS }
        : canReachDelivery
          ? {
              state: deliveryState,
              updatedAt: deliveryUpdatedAt,
              onRetry: retryDelivery,
              surface: "settings-general-delivery",
              areas: ["entregas"],
              panels: ["saida", "faixas"],
            }
          : null,
    [
      canView,
      engine.remote,
      canReachDelivery,
      deliveryState,
      deliveryUpdatedAt,
      retryDelivery,
    ],
  );
  // O resumo da aba exige todas as leituras permitidas. Uma filial lida nao
  // torna a configuracao de entrega conhecida, nem o inverso.
  const overallRemote = aggregateRemoteDataSources([
    { state: engine.state, updatedAt: engine.updatedAt, enabled: canView },
    {
      state: deliveryState,
      updatedAt: deliveryUpdatedAt,
      enabled: canReachDelivery,
    },
  ]);
  const overallState = overallRemote?.state;
  const overallUpdatedAt = overallRemote?.updatedAt ?? 0;
  useEffect(() => {
    if (overallState) onRemoteStateChange?.(overallState, overallUpdatedAt);
  }, [onRemoteStateChange, overallState, overallUpdatedAt]);

  const data = engine.data;
  const regional: Regional | null = useMemo(
    () =>
      data
        ? {
            timeZone: data.timezone,
            currency: data.currency,
            locale: data.locale,
          }
        : null,
    [data],
  );
  const shown = regional && pending ? { ...regional, ...pending } : regional;
  const origin = canReachDelivery ? originState(location) : "loading";
  const deliveryDirty = dirtyParts.saida || dirtyParts.faixas;
  useEffect(() => {
    onLocalDraftChange?.(deliveryDirty);
  }, [deliveryDirty, onLocalDraftChange]);
  useEffect(() => () => onLocalDraftChange?.(false), [onLocalDraftChange]);

  const def = useMemo(
    () => generalTabDef({ canView, canReachDelivery }),
    [canView, canReachDelivery],
  );

  const context: GeneralTabContext = {
    token,
    fields: props.fields,
    canView,
    canManage,
    canReachDelivery,
    canManageDelivery,
    engine,
    regional,
    shown,
    pending,
    setPending,
    now,
    device,
    location: canReachDelivery ? location : null,
    config: canReachDelivery ? config : null,
    origin,
    deliveryDirty,
    setDeliveryDirty,
  };

  const writable = (canView && canManage) || canManageDelivery;
  const saveState: KitSaveState = engine.saving
    ? "saving"
    : engine.failure
      ? "error"
      : deliveryDirty
        ? "draft"
        : overallState === "initial-loading"
          ? "loading"
          : !overallState || !isRemoteAuthorityKnown(overallState)
            ? "unread"
            : writable
              ? "saved"
              : "readonly";

  return (
    <GeneralContext.Provider value={context}>
      <GeneralShell
        def={def}
        settingsNav={props.settingsNav}
        crumbNote={
          props.draftElsewhere ? t("settings.kit.crumb.draftNote") : null
        }
        sessionScope={props.sessionScope}
        remote={remote}
        saveState={saveState}
        savedAt={engine.lastSavedAt}
        failure={engine.failure}
        previewDraft={Boolean(pending)}
        origin={origin}
      />
    </GeneralContext.Provider>
  );
}

// Os tres paineis de escolha sao leves: montam escondidos no ocioso, e o
// primeiro toque num cartao so mostra a gaveta. Os de entrega NAO entram: o
// mapa so monta quando o painel abre.
const PREWARM = ["fuso", "moeda", "idioma"] as const;

function GeneralShell({
  def,
  settingsNav,
  crumbNote,
  saveState,
  savedAt,
  failure,
  previewDraft,
  origin,
  sessionScope,
  remote,
}: {
  def: KitTabDef;
  settingsNav?: ReactNode;
  crumbNote: string | null;
  sessionScope?: string | null;
  remote: KitRemote | null;
  saveState: KitSaveState;
  savedAt: number | null;
  failure: string | null;
  previewDraft: boolean;
  origin: ReturnType<typeof originState>;
}) {
  const panelValue = useGeneralPanelValue();
  return (
    <KitShell
      def={def}
      sessionScope={sessionScope}
      remote={remote}
      settingsNav={settingsNav}
      crumbNote={crumbNote}
      summary={<GeneralSummary />}
      saveState={saveState}
      savedAt={savedAt}
      failure={failure}
      issues={(area) =>
        area === "entregas" && origin === "missing"
          ? { count: 1, tone: "bad" }
          : null
      }
      preview={<GeneralPreview />}
      previewDraft={previewDraft}
      mobileHero={<GeneralMobileHero />}
      panelValue={panelValue}
      prewarm={PREWARM}
    />
  );
}
