import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import { withLocalePart } from "../../i18n";
import { apiFetch } from "../../lib/api";
import { serverErrorCode } from "../../lib/operator-error";
import { SinapseQualitySection } from "./SinapseQualitySection";
import {
  SINAPSE_LOAD_POLICIES,
  SINAPSE_MATRIX_PROVIDERS,
  SINAPSE_MODES,
  SINAPSE_NUMBER_RULES,
  SINAPSE_QUALITY_POLICIES,
  arrivalIfMatch,
  buildArrivalBody,
  buildCourierCapacityBody,
  courierCapacityDraft,
  type CourierCapacityDraft,
  type CourierCapacityRow,
  draftFromConfig,
  effectiveModeKey,
  matrixStatusKey,
  modeSelectable,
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

type Props = { token: string };

function randomKey(): string {
  return `sinapse.config.${
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}.${Math.random().toString(36).slice(2)}`
  }`;
}

export function SinapseArrivalPanel({ token }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const reasonId = useId();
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
  const [notice, setNotice] = useState<string | null>(null);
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
      <section className="set-panel" role="status">
        <p>{t("settings.sinapseArrival.loadFailed")}</p>
        <button type="button" onClick={() => void query.refetch()}>
          {t("settings.sinapseArrival.retry")}
        </button>
      </section>
    );
  }
  if (!dto || !draft) {
    return (
      <section className="set-panel" aria-busy="true">
        <p>{t("settings.sinapseArrival.loading")}</p>
      </section>
    );
  }

  const problemFor = (field: string) =>
    problems.find((problem) => problem.field === field) ?? null;
  const layer = (mode: string) => t(`settings.sinapseArrival.modes.${mode}`);

  function submit() {
    if (!dto || !draft) return;
    const built = buildArrivalBody(dto, draft);
    setProblems(built.problems);
    setNotice(null);
    if (built.problems.length > 0) return;
    if (!built.body) {
      setNotice(t("settings.sinapseArrival.nothingToSave"));
      return;
    }
    save.mutate({ body: built.body, ifMatch: arrivalIfMatch(dto) });
  }

  return (
    <section className="set-panel" aria-labelledby={`${reasonId}-title`}>
      <h2 id={`${reasonId}-title`}>{t("settings.sinapseArrival.title")}</h2>
      <p>{t("settings.sinapseArrival.intro")}</p>

      <h3>{t("settings.sinapseArrival.modeTitle")}</h3>
      <p role="status">{t(effectiveModeKey(dto))}</p>
      <ul>
        <li>
          {t("settings.sinapseArrival.layers.env", {
            mode: layer(dto.mode.env),
          })}
        </li>
        <li>
          {t(
            dto.mode.tenantAssist
              ? "settings.sinapseArrival.layers.tenantOn"
              : "settings.sinapseArrival.layers.tenantOff",
          )}
        </li>
        <li>
          {t("settings.sinapseArrival.layers.branch", {
            mode: layer(dto.mode.branch),
          })}
        </li>
      </ul>
      <fieldset>
        <legend>{t("settings.sinapseArrival.branchMode")}</legend>
        {SINAPSE_MODES.map((mode) => (
          <label key={mode}>
            <input
              type="radio"
              name={`${reasonId}-mode`}
              value={mode}
              checked={draft.mode === mode}
              disabled={!modeSelectable(dto, mode) || save.isPending}
              onChange={() => setDraft({ ...draft, mode })}
            />
            {layer(mode)} — {t(`settings.sinapseArrival.modeHelp.${mode}`)}
          </label>
        ))}
        {!modeSelectable(dto, "ASSIST") && (
          <p>
            {t(
              dto.mode.ceilingLimitedBy === "TENANT"
                ? "settings.sinapseArrival.ceiling.tenant"
                : "settings.sinapseArrival.ceiling.env",
            )}
          </p>
        )}
      </fieldset>
      {draft.mode !== dto.mode.branch && (
        <label htmlFor={`${reasonId}-reason`}>
          {t("settings.sinapseArrival.reason")}
          <textarea
            id={`${reasonId}-reason`}
            value={draft.reason}
            maxLength={500}
            aria-invalid={problemFor("reason") ? true : undefined}
            onChange={(event) =>
              setDraft({ ...draft, reason: event.target.value })
            }
          />
          {problemFor("reason") && (
            <span role="alert">
              {t("settings.sinapseArrival.reasonRequired")}
            </span>
          )}
        </label>
      )}

      <h3>{t("settings.sinapseArrival.rulesTitle")}</h3>
      <p>{t("settings.sinapseArrival.rulesIntro")}</p>
      {SINAPSE_NUMBER_RULES.map((rule) => {
        const problem = problemFor(rule.key);
        const fieldId = `${reasonId}-${rule.key}`;
        return (
          <label key={rule.key} htmlFor={fieldId}>
            {t(`settings.sinapseArrival.rules.${rule.key}`)}
            <input
              id={fieldId}
              inputMode="decimal"
              value={draft.numbers[rule.key]}
              aria-invalid={problem ? true : undefined}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  numbers: { ...draft.numbers, [rule.key]: event.target.value },
                })
              }
            />
            <small>
              {t(`settings.sinapseArrival.units.${rule.unit}`)} ·{" "}
              {t("settings.sinapseArrival.default", {
                value: dto.defaults[rule.key] / rule.scale,
              })}
            </small>
            {problem && "min" in problem && (
              <span role="alert">
                {t("settings.sinapseArrival.range", {
                  min: problem.min / rule.scale,
                  max: problem.max / rule.scale,
                })}
              </span>
            )}
          </label>
        );
      })}
      <label>
        <input
          type="checkbox"
          checked={draft.returnToStore}
          onChange={(event) =>
            setDraft({ ...draft, returnToStore: event.target.checked })
          }
        />
        {t("settings.sinapseArrival.rules.returnToStore")}
      </label>

      <h3>{t("settings.sinapseArrival.policies.title")}</h3>
      <p>{t("settings.sinapseArrival.policies.intro")}</p>
      <fieldset>
        <legend>
          {t("settings.sinapseArrival.policies.qualityLimitPolicy")}
        </legend>
        {SINAPSE_QUALITY_POLICIES.map((policy) => (
          <label key={policy}>
            <input
              type="radio"
              name={`${reasonId}-quality-policy`}
              value={policy}
              checked={draft.qualityLimitPolicy === policy}
              disabled={save.isPending}
              onChange={() => setDraft({ ...draft, qualityLimitPolicy: policy })}
            />
            {t(`settings.sinapseArrival.policies.${policy}`)}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>
          {t("settings.sinapseArrival.policies.loadCompatibilityPolicy")}
        </legend>
        {SINAPSE_LOAD_POLICIES.map((policy) => (
          <label key={policy}>
            <input
              type="radio"
              name={`${reasonId}-load-policy`}
              value={policy}
              checked={draft.loadCompatibilityPolicy === policy}
              disabled={save.isPending}
              onChange={() =>
                setDraft({ ...draft, loadCompatibilityPolicy: policy })
              }
            />
            {t(`settings.sinapseArrival.policies.${policy}`)}
          </label>
        ))}
      </fieldset>

      <h3>{t("settings.sinapseArrival.router.title")}</h3>
      <p>{t("settings.sinapseArrival.router.intro")}</p>
      <fieldset>
        <legend>{t("settings.sinapseArrival.router.provider")}</legend>
        {SINAPSE_MATRIX_PROVIDERS.map((provider) => (
          <label key={provider}>
            <input
              type="radio"
              name={`${reasonId}-matrix-provider`}
              value={provider}
              checked={draft.matrixProvider === provider}
              disabled={save.isPending}
              onChange={() => setDraft({ ...draft, matrixProvider: provider })}
            />
            {t(`settings.sinapseArrival.router.providers.${provider}`)}
          </label>
        ))}
      </fieldset>
      <label htmlFor={`${reasonId}-matrix-budget`}>
        {t("settings.sinapseArrival.router.budget")}
        <input
          id={`${reasonId}-matrix-budget`}
          inputMode="numeric"
          value={draft.matrixBudget}
          aria-invalid={problemFor("matrixBudget") ? true : undefined}
          onChange={(event) =>
            setDraft({ ...draft, matrixBudget: event.target.value })
          }
        />
        {problemFor("matrixBudget") && (
          <span role="alert">
            {t(
              problemFor("matrixBudget")?.kind === "requiredForProvider"
                ? "settings.sinapseArrival.router.budgetRequired"
                : "settings.sinapseArrival.router.budgetRange",
            )}
          </span>
        )}
      </label>
      <p role="status">{t(matrixStatusKey(dto.matrix))}</p>
      {dto.matrix && (
        <p>
          {t("settings.sinapseArrival.router.usage", {
            used: dto.matrix.usedToday,
            budget: dto.rules.matrixDailyElementBudget ?? 0,
          })}
        </p>
      )}

      <button
        type="button"
        className="set-save"
        disabled={save.isPending}
        onClick={submit}
      >
        {save.isPending
          ? t("settings.sinapseArrival.saving")
          : t("settings.sinapseArrival.save")}
      </button>
      {notice && <p role="status">{notice}</p>}
      <p>
        {dto.source === "DEFAULT"
          ? t("settings.sinapseArrival.sourceDefault")
          : t("settings.sinapseArrival.sourceBranch", {
              revision: dto.revision,
            })}
      </p>

      <SinapseQualitySection token={token} />

      <CourierCapacitySection token={token} defaults={dto.rules} />

      <OutcomeResults token={token} />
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
    <section aria-labelledby="sinapse-outcomes-title">
      <h3 id="sinapse-outcomes-title">
        {t("settings.sinapseArrival.outcomes.title")}
      </h3>
      <p>{t("settings.sinapseArrival.outcomes.intro")}</p>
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
 * sem ela a tabela so mostra. O veiculo e so leitura: nao muda a capacidade.
 */
function CourierCapacitySection({
  token,
  defaults,
}: {
  token: string;
  defaults: { defaultCapacityUnits: number; defaultMaxStops: number };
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
  return (
    <section aria-labelledby="sinapse-capacity-title">
      <h3 id="sinapse-capacity-title">
        {t("settings.sinapseArrival.capacity.title")}
      </h3>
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
        <table>
          <thead>
            <tr>
              <th scope="col">
                {t("settings.sinapseArrival.capacity.courier")}
              </th>
              <th scope="col">
                {t("settings.sinapseArrival.capacity.vehicle")}
              </th>
              <th scope="col">{t("settings.sinapseArrival.capacity.items")}</th>
              <th scope="col">{t("settings.sinapseArrival.capacity.stops")}</th>
              <th scope="col">
                <span className="sr-only">
                  {t("settings.sinapseArrival.capacity.actions")}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const draft = drafts[row.id] ?? courierCapacityDraft(row);
              const built = buildCourierCapacityBody(row, draft);
              const edit = (key: keyof CourierCapacityDraft, value: string) =>
                setDrafts((all) => ({
                  ...all,
                  [row.id]: { ...draft, [key]: value },
                }));
              return (
                <tr key={row.id}>
                  <th scope="row">{row.name}</th>
                  <td>{row.vehicle}</td>
                  {(["capacityUnits", "maxStops"] as const).map((key) => (
                    <td key={key}>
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
                        disabled={!canEdit}
                        aria-invalid={
                          built.problems.includes(key) ? true : undefined
                        }
                        onChange={(event) => edit(key, event.target.value)}
                      />
                    </td>
                  ))}
                  <td>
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
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
