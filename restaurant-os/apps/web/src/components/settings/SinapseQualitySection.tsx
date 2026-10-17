import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../lib/api";
import { serverErrorCode } from "../../lib/operator-error";
import {
  buildPackagingBody,
  buildRuleBody,
  formatQualityTags,
  packagingDraft,
  qualityRowIfMatch,
  ruleDraft,
  type PackagingBody,
  type PackagingDraft,
  type QualityProblem,
  type RuleBody,
  type RuleDraft,
  type SinapsePackagingRow,
  type SinapseQualityConfigDto,
  type SinapseQualityRuleRow,
} from "./sinapse-arrival-config";

/**
 * EMBALAGENS E REGRAS DE QUALIDADE (Entregas V3 8.5, V3-AI05) — a secao do
 * painel "Sinapse Chegada", no MESMO chunk lazy (nada disto viaja com a rota
 * de Configuracoes na abertura).
 *
 * O cadastro entra no calculo: o retrato le as regras ativas a cada plano. A
 * tela diz o limite como regra da loja ("minutos depois de pronto"), nunca
 * como medicao. Criar e POST; editar e desativar e PUT com `If-Match` da
 * revisao da linha e uma chave de idempotencia por gesto. 412 rele a lista.
 */

const QUERY_KEY = ["settings", "sinapse-arrival", "quality"] as const;

type Editing =
  | { kind: "packaging"; id: string | null }
  | { kind: "rule"; id: string | null }
  | null;

function gestureKey(): string {
  return `sinapse.quality.${
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}.${Math.random().toString(36).slice(2)}`
  }`;
}

export function SinapseQualitySection({
  token,
  onLocalDraftChange,
}: {
  token: string;
  onLocalDraftChange?: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) =>
      apiFetch<SinapseQualityConfigDto>("/delivery/sinapse/quality", {
        token,
        signal,
      }),
  });
  const [editing, setEditing] = useState<Editing>(null);
  const [packDraft, setPackDraft] = useState<PackagingDraft>(
    packagingDraft(null),
  );
  const [rDraft, setRDraft] = useState<RuleDraft>(ruleDraft(null));
  const [problems, setProblems] = useState<QualityProblem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const key = useRef<string | null>(null);

  const save = useMutation({
    mutationFn: (value: {
      path: string;
      method: "POST" | "PUT";
      body: PackagingBody | RuleBody;
      ifMatch?: string;
    }) =>
      apiFetch<{ changed: boolean }>(value.path, {
        method: value.method,
        token,
        body: value.body,
        ...(value.ifMatch ? { headers: { "If-Match": value.ifMatch } } : {}),
        idempotencyKey: (key.current ??= gestureKey()),
      }),
    onSuccess: () => {
      key.current = null;
      setEditing(null);
      setNotice(t("settings.sinapseArrival.quality.saved"));
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      // A doca rele o plano com o cadastro novo.
      void queryClient.invalidateQueries({ queryKey: ["delivery"] });
    },
    onError: (error) => {
      key.current = null;
      const code = serverErrorCode(error);
      if (code === "SINAPSE_QUALITY_STALE") {
        setEditing(null);
        setNotice(t("settings.sinapseArrival.quality.stale"));
        void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
        return;
      }
      setNotice(
        code
          ? t(`settings.sinapseArrival.quality.errors.${code}`, {
              defaultValue: t("settings.sinapseArrival.quality.saveFailed"),
            })
          : t("settings.sinapseArrival.quality.saveFailed"),
      );
    },
  });

  const dto = query.data ?? null;
  const dirty =
    editing?.kind === "packaging"
      ? JSON.stringify(packDraft) !==
        JSON.stringify(
          packagingDraft(
            dto?.packaging.find((row) => row.id === editing.id) ?? null,
          ),
        )
      : editing?.kind === "rule"
        ? JSON.stringify(rDraft) !==
          JSON.stringify(
            ruleDraft(dto?.rules.find((row) => row.id === editing.id) ?? null),
          )
        : false;
  useEffect(() => {
    onLocalDraftChange?.(dirty);
  }, [dirty, onLocalDraftChange]);
  useEffect(() => () => onLocalDraftChange?.(false), [onLocalDraftChange]);
  if (query.isError && !dto) {
    return (
      <p role="status">{t("settings.sinapseArrival.quality.loadFailed")}</p>
    );
  }
  if (!dto) {
    return (
      <p aria-busy="true">{t("settings.sinapseArrival.quality.loading")}</p>
    );
  }

  const packagingById = new Map(dto.packaging.map((p) => [p.id, p]));
  const limitText = (value: number | null) =>
    value === null
      ? t("settings.sinapseArrival.quality.limitNone")
      : t("settings.sinapseArrival.quality.limitValue", { value });

  function editPackaging(row: SinapsePackagingRow | null) {
    setEditing({ kind: "packaging", id: row?.id ?? null });
    setPackDraft(packagingDraft(row));
    setProblems([]);
    setNotice(null);
  }
  function editRule(row: SinapseQualityRuleRow | null) {
    setEditing({ kind: "rule", id: row?.id ?? null });
    setRDraft(ruleDraft(row));
    setProblems([]);
    setNotice(null);
  }
  function submitPackaging(row: SinapsePackagingRow | null) {
    const built = buildPackagingBody(row, packDraft);
    setProblems(built.problems);
    if (built.problems.length > 0 || !built.body) {
      if (built.problems.length === 0) setEditing(null);
      return;
    }
    save.mutate(
      row
        ? {
            path: `/delivery/sinapse/quality/packaging/${row.id}`,
            method: "PUT",
            body: built.body,
            ifMatch: qualityRowIfMatch(row),
          }
        : {
            path: "/delivery/sinapse/quality/packaging",
            method: "POST",
            body: built.body,
          },
    );
  }
  function submitRule(row: SinapseQualityRuleRow | null) {
    const built = buildRuleBody(row, rDraft);
    setProblems(built.problems);
    if (built.problems.length > 0 || !built.body) {
      if (built.problems.length === 0) setEditing(null);
      return;
    }
    save.mutate(
      row
        ? {
            path: `/delivery/sinapse/quality/rules/${row.id}`,
            method: "PUT",
            body: built.body,
            ifMatch: qualityRowIfMatch(row),
          }
        : {
            path: "/delivery/sinapse/quality/rules",
            method: "POST",
            body: built.body,
          },
    );
  }

  const problemList = problems.length > 0 && (
    <ul role="alert">
      {problems.map((problem) => (
        <li key={problem}>
          {t(`settings.sinapseArrival.quality.problems.${problem}`)}
        </li>
      ))}
    </ul>
  );

  const packagingForm = (row: SinapsePackagingRow | null) => (
    <fieldset disabled={save.isPending}>
      <legend>
        {row ? row.name : t("settings.sinapseArrival.quality.newPackaging")}
      </legend>
      <label>
        {t("settings.sinapseArrival.quality.name")}
        <input
          value={packDraft.name}
          maxLength={60}
          aria-invalid={problems.includes("name") || undefined}
          onChange={(e) => setPackDraft({ ...packDraft, name: e.target.value })}
        />
      </label>
      <label>
        {t("settings.sinapseArrival.quality.limit")}
        <input
          inputMode="numeric"
          value={packDraft.limit}
          placeholder={t("settings.sinapseArrival.quality.limitNone")}
          aria-invalid={problems.includes("limit") || undefined}
          onChange={(e) =>
            setPackDraft({ ...packDraft, limit: e.target.value })
          }
        />
      </label>
      <label>
        {t("settings.sinapseArrival.quality.tags")}
        <input
          value={packDraft.tags}
          placeholder={t("settings.sinapseArrival.quality.tagsHelp")}
          aria-invalid={problems.includes("tags") || undefined}
          onChange={(e) => setPackDraft({ ...packDraft, tags: e.target.value })}
        />
      </label>
      <label>
        {t("settings.sinapseArrival.quality.incompatibleTags")}
        <input
          value={packDraft.incompatibleTags}
          placeholder={t("settings.sinapseArrival.quality.tagsHelp")}
          aria-invalid={
            problems.includes("incompatibleTags") ||
            problems.includes("conflict") ||
            undefined
          }
          onChange={(e) =>
            setPackDraft({ ...packDraft, incompatibleTags: e.target.value })
          }
        />
      </label>
      {row && (
        <label>
          <input
            type="checkbox"
            checked={packDraft.isActive}
            onChange={(e) =>
              setPackDraft({ ...packDraft, isActive: e.target.checked })
            }
          />
          {t("settings.sinapseArrival.quality.active")}
        </label>
      )}
      {problemList}
      <button
        type="button"
        disabled={save.isPending}
        onClick={() => submitPackaging(row)}
      >
        {save.isPending
          ? t("settings.sinapseArrival.quality.saving")
          : row
            ? t("settings.sinapseArrival.quality.save")
            : t("settings.sinapseArrival.quality.create")}
      </button>
      <button type="button" onClick={() => setEditing(null)}>
        {t("settings.sinapseArrival.quality.cancel")}
      </button>
    </fieldset>
  );

  const targets =
    rDraft.targetType === "PRODUCT"
      ? dto.targets.products
      : dto.targets.categories;
  const ruleForm = (row: SinapseQualityRuleRow | null) => (
    <fieldset disabled={save.isPending}>
      <legend>
        {row
          ? (row.targetName ??
            t("settings.sinapseArrival.quality.targetMissing"))
          : t("settings.sinapseArrival.quality.newRule")}
      </legend>
      {!row && (
        <>
          <label>
            {t("settings.sinapseArrival.quality.target")}
            <select
              value={rDraft.targetType}
              onChange={(e) =>
                setRDraft({
                  ...rDraft,
                  targetType: e.target.value as RuleDraft["targetType"],
                  targetId: "",
                })
              }
            >
              <option value="CATEGORY">
                {t("settings.sinapseArrival.quality.targetType.CATEGORY")}
              </option>
              <option value="PRODUCT">
                {t("settings.sinapseArrival.quality.targetType.PRODUCT")}
              </option>
            </select>
          </label>
          <label>
            {t(
              `settings.sinapseArrival.quality.targetType.${rDraft.targetType}`,
            )}
            <select
              value={rDraft.targetId}
              aria-invalid={problems.includes("target") || undefined}
              onChange={(e) =>
                setRDraft({ ...rDraft, targetId: e.target.value })
              }
            >
              <option value="">
                {t("settings.sinapseArrival.quality.targetPick")}
              </option>
              {targets.map((target) => (
                <option key={target.id} value={target.id}>
                  {target.name}
                </option>
              ))}
            </select>
          </label>
          {dto.targets.truncated && (
            <p>{t("settings.sinapseArrival.quality.targetsTruncated")}</p>
          )}
        </>
      )}
      <label>
        {t("settings.sinapseArrival.quality.packaging")}
        <select
          value={rDraft.packagingProfileId}
          onChange={(e) =>
            setRDraft({ ...rDraft, packagingProfileId: e.target.value })
          }
        >
          <option value="">
            {t("settings.sinapseArrival.quality.packagingNone")}
          </option>
          {dto.packaging
            .filter((p) => p.isActive || p.id === rDraft.packagingProfileId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        {t("settings.sinapseArrival.quality.limit")}
        <input
          inputMode="numeric"
          value={rDraft.limit}
          placeholder={t("settings.sinapseArrival.quality.limitNone")}
          aria-invalid={problems.includes("limit") || undefined}
          onChange={(e) => setRDraft({ ...rDraft, limit: e.target.value })}
        />
      </label>
      <label>
        {t("settings.sinapseArrival.quality.tags")}
        <input
          value={rDraft.tags}
          placeholder={t("settings.sinapseArrival.quality.tagsHelp")}
          aria-invalid={problems.includes("tags") || undefined}
          onChange={(e) => setRDraft({ ...rDraft, tags: e.target.value })}
        />
      </label>
      {row && (
        <label>
          <input
            type="checkbox"
            checked={rDraft.isActive}
            onChange={(e) =>
              setRDraft({ ...rDraft, isActive: e.target.checked })
            }
          />
          {t("settings.sinapseArrival.quality.active")}
        </label>
      )}
      {problemList}
      <button
        type="button"
        disabled={save.isPending}
        onClick={() => submitRule(row)}
      >
        {save.isPending
          ? t("settings.sinapseArrival.quality.saving")
          : row
            ? t("settings.sinapseArrival.quality.save")
            : t("settings.sinapseArrival.quality.create")}
      </button>
      <button type="button" onClick={() => setEditing(null)}>
        {t("settings.sinapseArrival.quality.cancel")}
      </button>
    </fieldset>
  );

  const isEditing = (kind: "packaging" | "rule", id: string | null) =>
    editing?.kind === kind && editing.id === id;

  return (
    <section aria-labelledby={`${baseId}-quality`}>
      <h3 id={`${baseId}-quality`}>
        {t("settings.sinapseArrival.quality.title")}
      </h3>
      <p>{t("settings.sinapseArrival.quality.intro")}</p>

      <h4>{t("settings.sinapseArrival.quality.packagingTitle")}</h4>
      {dto.packaging.length === 0 && (
        <p>{t("settings.sinapseArrival.quality.packagingEmpty")}</p>
      )}
      <ul>
        {dto.packaging.map((row) => (
          <li key={row.id} data-active={row.isActive}>
            {isEditing("packaging", row.id) ? (
              packagingForm(row)
            ) : (
              <>
                <strong>{row.name}</strong>
                {" · "}
                {limitText(row.maxMinutesAfterReady)}
                {row.tags.length > 0 && ` · ${formatQualityTags(row.tags)}`}
                {row.incompatibleTags.length > 0 &&
                  ` · ${t("settings.sinapseArrival.quality.incompatibleTags")}: ${formatQualityTags(row.incompatibleTags)}`}
                {!row.isActive &&
                  ` · ${t("settings.sinapseArrival.quality.inactive")}`}{" "}
                <button type="button" onClick={() => editPackaging(row)}>
                  {t("settings.sinapseArrival.quality.edit")}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {isEditing("packaging", null) ? (
        packagingForm(null)
      ) : (
        <button type="button" onClick={() => editPackaging(null)}>
          {t("settings.sinapseArrival.quality.newPackaging")}
        </button>
      )}

      <h4>{t("settings.sinapseArrival.quality.rulesTitle")}</h4>
      {dto.rules.length === 0 && (
        <p>{t("settings.sinapseArrival.quality.rulesEmpty")}</p>
      )}
      <ul>
        {dto.rules.map((row) => (
          <li
            key={row.id}
            data-active={row.isActive}
            data-target-missing={row.targetMissing || undefined}
          >
            {isEditing("rule", row.id) ? (
              ruleForm(row)
            ) : (
              <>
                {t(
                  `settings.sinapseArrival.quality.targetType.${row.targetType}`,
                )}
                {": "}
                <strong>
                  {row.targetName ??
                    t("settings.sinapseArrival.quality.targetMissing")}
                </strong>
                {" · "}
                {limitText(row.maxMinutesAfterReady)}
                {row.packagingProfileId &&
                  ` · ${t("settings.sinapseArrival.quality.packaging")}: ${
                    packagingById.get(row.packagingProfileId)?.name ?? "—"
                  }`}
                {row.tags.length > 0 && ` · ${formatQualityTags(row.tags)}`}
                {!row.isActive &&
                  ` · ${t("settings.sinapseArrival.quality.inactive")}`}{" "}
                <button type="button" onClick={() => editRule(row)}>
                  {t("settings.sinapseArrival.quality.edit")}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {isEditing("rule", null) ? (
        ruleForm(null)
      ) : (
        <button type="button" onClick={() => editRule(null)}>
          {t("settings.sinapseArrival.quality.newRule")}
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
