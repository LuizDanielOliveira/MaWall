import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Bike,
  Clock3,
  Route,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useAuth } from "../../auth/use-auth";
import { withLocalePart } from "../../i18n";
import { apiFetch } from "../../lib/api";
import { serverErrorCode } from "../../lib/operator-error";
import { SinapseQualitySection } from "./SinapseQualitySection";
import {
  ArrivalHelp,
  ArrivalJourney,
  ArrivalOverview,
  SinapseArrivalForm,
  type ArrivalSection,
} from "./SinapseArrivalForm";
import "./sinapse-arrival.css";
import {
  arrivalIfMatch,
  buildArrivalBody,
  buildCourierCapacityBody,
  courierCapacityDraft,
  type CourierCapacityDraft,
  type CourierCapacityRow,
  draftFromConfig,
  type SinapseArrivalBody,
  type SinapseArrivalConfigDto,
  type SinapseArrivalDraft,
  type SinapseDraftProblem,
} from "./sinapse-arrival-config";

/**
 * A SINAPSE CHEGADA DA FILIAL, EM CONFIGURACOES (Entregas V3 8.3).
 *
 * Painel buscado por `import()` so quando a aba abre, com o texto na parte
 * `sinapseConfig` do catalogo: a rota de Configuracoes nao paga por ele na
 * abertura. Duas secoes nesta etapa:
 *
 *  - MODO: as tres camadas (ambiente, chave do tenant, filial), o modo
 *    efetivo e quem o segura; escolher o modo da filial com motivo;
 *  - REGRAS: espera na loja, atendimento, folga de coleta, volta, paralelismo
 *    da cozinha, fallback de preparo e velocidade da estimativa — os numeros
 *    que o planejador usa, com o padrao ao lado;
 *  - QUALIDADE (8.5): as politicas (so avisar, ou mudar o plano) salvas com
 *    as regras, e o cadastro de embalagens e regras por categoria/produto;
 *  - ROTEIRIZADOR (8.6): pedir a matriz dirigida (perfil carro) com
 *    orcamento diario, e ver qual trava segura (filial, ambiente, token) e
 *    o uso do dia;
 *  - RESULTADOS (8.8): o que a Sinapse previu contra o que aconteceu. A
 *    secao chega por `import()` so no toque em "Ver os resultados", com a
 *    parte `sinapseOutcome` do catalogo; quem so configura nao a baixa.
 *
 * SALVAR e um PUT com `If-Match` da revisao lida e uma chave de idempotencia
 * por GESTO (a mesma num reenvio da rede, outra no proximo salvar). Revisao
 * velha (412) nao e "erro": outra pessoa salvou — a tela rele e diz isso.
 */

const QUERY_KEY = ["settings", "sinapse-arrival"] as const;

type Props = { token: string; onLocalDraftChange?: (dirty: boolean) => void };

function randomKey(): string {
  return `sinapse.config.${
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}.${Math.random().toString(36).slice(2)}`
  }`;
}

export function SinapseArrivalPanel({ token, onLocalDraftChange }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const reasonId = useId();
  const { user } = useAuth();
  const canManage = Boolean(
    user?.permissions?.includes("delivery.config.manage"),
  );
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) =>
      apiFetch<SinapseArrivalConfigDto>("/delivery/sinapse/config", {
        token,
        signal,
      }),
  });
  const dto = query.data ?? null;
  const [draft, setDraft] = useState<SinapseArrivalDraft | null>(null);
  const [problems, setProblems] = useState<SinapseDraftProblem[]>([]);
  const [qualityDirty, setQualityDirty] = useState(false);
  const [capacityDirty, setCapacityDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<ArrivalSection>("mode");
  // Uma chave por gesto: nasce na primeira tentativa de salvar e morre no sucesso.
  const gestureKey = useRef<string | null>(null);

  // Uma revisao NOVA do servidor recomeca o rascunho (inclusive depois do
  // 412); uma releitura da mesma revisao nao apaga o que esta sendo digitado.
  const seenRevision = useRef<number | null>(null);
  useEffect(() => {
    if (!dto || dto.revision === seenRevision.current) return;
    seenRevision.current = dto.revision;
    setDraft(draftFromConfig(dto));
  }, [dto]);

  const dirty =
    qualityDirty ||
    capacityDirty ||
    Boolean(
      dto &&
      draft &&
      JSON.stringify(draft) !== JSON.stringify(draftFromConfig(dto)),
    );
  useEffect(() => {
    onLocalDraftChange?.(dirty);
  }, [dirty, onLocalDraftChange]);
  useEffect(() => () => onLocalDraftChange?.(false), [onLocalDraftChange]);

  const save = useMutation({
    mutationFn: (value: { body: SinapseArrivalBody; ifMatch: string }) =>
      apiFetch<SinapseArrivalConfigDto & { changed: boolean }>(
        "/delivery/sinapse/config",
        {
          method: "PUT",
          token,
          body: value.body,
          headers: { "If-Match": value.ifMatch },
          idempotencyKey: (gestureKey.current ??= randomKey()),
        },
      ),
    onSuccess: (result) => {
      gestureKey.current = null;
      seenRevision.current = result.revision;
      queryClient.setQueryData(QUERY_KEY, result);
      setDraft(draftFromConfig(result));
      setNotice(t("settings.sinapseArrival.saved"));
      // A doca rele o instantaneo (o cartao so monta em ASSIST).
      void queryClient.invalidateQueries({ queryKey: ["delivery"] });
    },
    onError: (error) => {
      gestureKey.current = null;
      const code = serverErrorCode(error);
      if (code === "SINAPSE_CONFIG_STALE") {
        setNotice(t("settings.sinapseArrival.stale"));
        void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
        return;
      }
      setNotice(
        code === "SINAPSE_MODE_ABOVE_CEILING"
          ? t("settings.sinapseArrival.aboveCeiling")
          : t("settings.sinapseArrival.saveFailed"),
      );
    },
  });

  if (query.isError && !dto) {
    return (
      <section className="sar" role="status">
        <p>{t("settings.sinapseArrival.loadFailed")}</p>
        <button type="button" onClick={() => void query.refetch()}>
          {t("settings.sinapseArrival.retry")}
        </button>
      </section>
    );
  }
  if (!dto || !draft) {
    return (
      <section className="sar" aria-busy="true">
        <p>{t("settings.sinapseArrival.loading")}</p>
      </section>
    );
  }

  function submit() {
    if (!dto || !draft || !canManage || save.isPending) return;
    const built = buildArrivalBody(dto, draft);
    setProblems(built.problems);
    setNotice(null);
    if (built.problems.length > 0) {
      const field = built.problems[0].field;
      setActiveSection(
        field === "mode" || field === "reason"
          ? "mode"
          : field === "matrixBudget"
            ? "router"
            : "timing",
      );
      return;
    }
    if (!built.body) {
      setNotice(t("settings.sinapseArrival.nothingToSave"));
      return;
    }
    save.mutate({ body: built.body, ifMatch: arrivalIfMatch(dto) });
  }

  const decisions = [
    { id: "mode", icon: SlidersHorizontal },
    { id: "timing", icon: Clock3 },
    { id: "router", icon: Route },
    { id: "quality", icon: ShieldCheck },
    { id: "couriers", icon: Bike },
    { id: "outcomes", icon: Activity },
  ] as const;
  return (
    <section className="sar" aria-label={t("settings.sinapseArrival.title")}>
      <ArrivalOverview dto={dto} draft={draft} />
      <nav
        className="sar-decisions"
        aria-label={t("settings.sinapseArrival.workspace.navigation")}
      >
        {decisions.map(({ id, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={activeSection === id ? "step" : undefined}
            aria-controls={reasonId + "-workspace"}
            onClick={() => setActiveSection(id)}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{t(`settings.sinapseArrival.workspace.tasks.${id}`)}</span>
            {(id === "quality" && qualityDirty) ||
            (id === "couriers" && capacityDirty) ? (
              <span
                className="sar-unsaved-dot"
                aria-label={t("settings.sinapseArrival.workspace.draft")}
              />
            ) : null}
          </button>
        ))}
      </nav>
      <div
        id={reasonId + "-workspace"}
        className="sar-workspace"
        role="region"
        aria-label={t(
          `settings.sinapseArrival.workspace.tasks.${activeSection}`,
        )}
      >
        <div className="sar-decision-intro">
          <p>
            {t(`settings.sinapseArrival.workspace.taskHints.${activeSection}`)}
          </p>
        </div>
        <div
          className="sar-editing-layout"
          data-timing={activeSection === "timing"}
          hidden={activeSection === "couriers" || activeSection === "outcomes"}
        >
          <SinapseArrivalForm
            activeSection={activeSection}
            dto={dto}
            draft={draft}
            problems={problems}
            canManage={canManage}
            saving={save.isPending}
            notice={notice}
            onChange={(next) => {
              if (save.isPending || !canManage) return;
              setDraft(next);
              setNotice(null);
              setProblems([]);
            }}
            onSave={submit}
          />
          {activeSection === "timing" ? (
            <ArrivalJourney dto={dto} draft={draft} />
          ) : null}
        </div>
        <div
          className="sar-independent"
          hidden={
            activeSection !== "quality" &&
            activeSection !== "couriers" &&
            activeSection !== "outcomes"
          }
        >
          <section className="sar-section" hidden={activeSection !== "quality"}>
            <div className="sar-heading">
              <h3>{t("settings.sinapseArrival.quality.title")}</h3>
              <ArrivalHelp
                topic="quality"
                title={t("settings.sinapseArrival.quality.title")}
              />
            </div>
            <p className="sar-muted">
              {t("settings.sinapseArrival.workspace.qualitySave")}
            </p>
            <fieldset className="sar-editable" disabled={!canManage}>
              <legend className="sr-only">
                {t("settings.sinapseArrival.quality.title")}
              </legend>
              <SinapseQualitySection
                token={token}
                onLocalDraftChange={setQualityDirty}
              />
            </fieldset>
          </section>
          <section
            className="sar-section"
            hidden={activeSection !== "couriers"}
          >
            <div className="sar-heading">
              <h3 id="sinapse-capacity-title">
                {t("settings.sinapseArrival.capacity.title")}
              </h3>
              <ArrivalHelp
                topic="capacity"
                title={t("settings.sinapseArrival.capacity.title")}
              />
            </div>
            <CourierCapacitySection
              token={token}
              defaults={dto.rules}
              onLocalDraftChange={setCapacityDirty}
            />
          </section>
          <div hidden={activeSection !== "outcomes"}>
            <OutcomeResults token={token} />
          </div>
        </div>
      </div>
    </section>
  );
}

type OutcomeView =
  typeof import("./SinapseOutcomeSection").SinapseOutcomeSection;
const loadOutcomeSection = withLocalePart("sinapseOutcome", () =>
  import("./SinapseOutcomeSection").then(
    (module) => module.SinapseOutcomeSection,
  ),
);

/**
 * RESULTADOS (8.8): o cabecalho e o botao ficam no painel; a secao (e o texto
 * dela) chega no toque. Se o chunk falha, a frase aparece e o botao continua.
 */
function OutcomeResults({ token }: { token: string }) {
  const { t } = useTranslation();
  const [View, setView] = useState<OutcomeView | null>(null);
  const [load, setLoad] = useState<"idle" | "loading" | "failed">("idle");
  const open = () => {
    if (load === "loading") return;
    setLoad("loading");
    loadOutcomeSection().then(
      (section) => {
        setView(() => section);
        setLoad("idle");
      },
      () => setLoad("failed"),
    );
  };
  return (
    <section
      className="sar-section sar-outcomes"
      aria-labelledby="sinapse-outcomes-title"
    >
      <h3 id="sinapse-outcomes-title">
        {t("settings.sinapseArrival.outcomes.title")}
      </h3>
      <p>{t("settings.sinapseArrival.outcomes.intro")}</p>
      <ArrivalHelp
        topic="outcomes"
        title={t("settings.sinapseArrival.outcomes.title")}
      />
      {View ? (
        <View token={token} />
      ) : (
        <button
          type="button"
          disabled={load === "loading"}
          aria-busy={load === "loading" || undefined}
          onClick={open}
        >
          {t("settings.sinapseArrival.outcomes.show")}
        </button>
      )}
      {load === "failed" && (
        <p role="alert">{t("settings.sinapseArrival.outcomes.loadError")}</p>
      )}
    </section>
  );
}

/**
 * A CAPACIDADE DE CADA ENTREGADOR (8.4, V3-AI03): a unidade dita
 * ("itens (aprox.)" = soma das quantidades, nao volume nem peso), o padrao da
 * filial ao lado e, por pessoa, o proprio numero ou "herda" (campo vazio).
 * Editar exige `delivery.courier.manage` — a mesma permissao da rota PATCH;
 * sem ela os cartoes so mostram. O veiculo e so leitura: nao muda a capacidade.
 */
function CourierCapacitySection({
  token,
  defaults,
  onLocalDraftChange,
}: {
  token: string;
  defaults: { defaultCapacityUnits: number; defaultMaxStops: number };
  onLocalDraftChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canEdit = Boolean(
    user?.permissions?.includes("delivery.courier.manage"),
  );
  const queryClient = useQueryClient();
  const couriers = useQuery({
    queryKey: ["settings", "sinapse-arrival", "couriers"],
    queryFn: ({ signal }) =>
      apiFetch<CourierCapacityRow[]>("/delivery/couriers", { token, signal }),
  });
  const [drafts, setDrafts] = useState<Record<string, CourierCapacityDraft>>(
    {},
  );
  const [rowNotice, setRowNotice] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (value: {
      id: string;
      body: { capacityUnits?: number | null; maxStops?: number | null };
    }) =>
      apiFetch<CourierCapacityRow>(`/delivery/couriers/${value.id}`, {
        method: "PATCH",
        token,
        body: value.body,
      }),
    onSuccess: (row) => {
      setDrafts((all) => ({ ...all, [row.id]: courierCapacityDraft(row) }));
      setRowNotice((all) => ({
        ...all,
        [row.id]: t("settings.sinapseArrival.capacity.saved"),
      }));
      void queryClient.invalidateQueries({
        queryKey: ["settings", "sinapse-arrival", "couriers"],
      });
    },
    onError: (_error, value) =>
      setRowNotice((all) => ({
        ...all,
        [value.id]: t("settings.sinapseArrival.capacity.saveFailed"),
      })),
  });

  const rows = (couriers.data ?? []).filter((row) => row.isActive);
  const dirty = rows.some(
    (row) =>
      drafts[row.id] &&
      JSON.stringify(drafts[row.id]) !==
        JSON.stringify(courierCapacityDraft(row)),
  );
  useEffect(() => {
    onLocalDraftChange(dirty);
  }, [dirty, onLocalDraftChange]);
  useEffect(() => () => onLocalDraftChange(false), [onLocalDraftChange]);
  return (
    <section className="sar-capacity" aria-labelledby="sinapse-capacity-title">
      <p>{t("settings.sinapseArrival.capacity.unit")}</p>
      <p>
        {t("settings.sinapseArrival.capacity.defaults", {
          units: defaults.defaultCapacityUnits,
          stops: defaults.defaultMaxStops,
        })}
      </p>
      {!canEdit && <p>{t("settings.sinapseArrival.capacity.readOnly")}</p>}
      {couriers.isError && (
        <p role="status">{t("settings.sinapseArrival.capacity.loadFailed")}</p>
      )}
      {couriers.isSuccess && rows.length === 0 && (
        <p>{t("settings.sinapseArrival.capacity.empty")}</p>
      )}
      {rows.length > 0 && (
        <div className="sar-courier-cards">
          {rows.map((row) => {
            const draft = drafts[row.id] ?? courierCapacityDraft(row);
            const built = buildCourierCapacityBody(row, draft);
            const edit = (key: keyof CourierCapacityDraft, value: string) => {
              if (!canEdit || save.isPending) return;
              setRowNotice((all) => ({ ...all, [row.id]: "" }));
              setDrafts((all) => ({
                ...all,
                [row.id]: { ...draft, [key]: value },
              }));
            };
            return (
              <article
                className="sar-courier-card"
                key={row.id}
                aria-label={row.name}
              >
                <header className="sar-courier-heading">
                  <span className="sar-courier-avatar" aria-hidden="true">
                    {row.name.trim().slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <h4>{row.name}</h4>
                    <small>
                      {t("settings.sinapseArrival.capacity.vehicle")}:{" "}
                      {t(
                        `settings.sinapseArrival.workspace.vehicles.${row.vehicle}`,
                        { defaultValue: row.vehicle },
                      )}
                    </small>
                  </div>
                </header>
                <div className="sar-courier-fields">
                  {(["capacityUnits", "maxStops"] as const).map((key) => (
                    <label className="sar-field" key={key}>
                      <span>
                        {t(
                          key === "capacityUnits"
                            ? "settings.sinapseArrival.capacity.items"
                            : "settings.sinapseArrival.capacity.stops",
                        )}
                      </span>
                      <input
                        inputMode="numeric"
                        aria-label={t(
                          key === "capacityUnits"
                            ? "settings.sinapseArrival.capacity.itemsOf"
                            : "settings.sinapseArrival.capacity.stopsOf",
                          { name: row.name },
                        )}
                        placeholder={t(
                          "settings.sinapseArrival.capacity.inherit",
                          {
                            value:
                              key === "capacityUnits"
                                ? defaults.defaultCapacityUnits
                                : defaults.defaultMaxStops,
                          },
                        )}
                        value={draft[key]}
                        disabled={!canEdit || save.isPending}
                        aria-invalid={
                          built.problems.includes(key) ? true : undefined
                        }
                        onChange={(event) => edit(key, event.target.value)}
                      />
                      <small>
                        {t("settings.sinapseArrival.workspace.inheritedValue", {
                          value:
                            key === "capacityUnits"
                              ? defaults.defaultCapacityUnits
                              : defaults.defaultMaxStops,
                        })}
                      </small>
                    </label>
                  ))}
                </div>
                <footer className="sar-courier-actions">
                  {canEdit && (
                    <button
                      type="button"
                      disabled={!built.body || save.isPending}
                      onClick={() =>
                        built.body &&
                        save.mutate({ id: row.id, body: built.body })
                      }
                    >
                      {t("settings.sinapseArrival.capacity.save")}
                    </button>
                  )}
                  {built.problems.length > 0 && (
                    <span role="alert">
                      {t("settings.sinapseArrival.capacity.range")}
                    </span>
                  )}
                  {rowNotice[row.id] && (
                    <span role="status">{rowNotice[row.id]}</span>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
