import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Tags } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import {
  FISCAL_CODE_FIELDS,
  fiscalGestureKey,
  putCategoryFiscalCodes,
  type FiscalCategoryRow,
  type FiscalCodesBody,
  type FiscalCodesList,
  type ProductFiscalField,
} from "../../../lib/fiscal-api";
import { serverErrorCode } from "../../../lib/operator-error";
import { rosMotion } from "../../../ui/use-surface-presence";
import { Button, type ButtonActionState } from "../../../ui/components/Button";
import { FiscalCodeFields } from "./FiscalCodeFields";
import { useFiscalLocalDraft } from "./fiscal-local-draft";
import {
  cascadeIndex,
  categoryStatus,
  changedCodeFields,
  codesBody,
  codesDraft,
  FISCAL_QUERY_KEYS,
  fiscalErrorMessage,
  gestureKeyFor,
  pendingCategories,
  requiredFiscalFields,
  serverFieldErrors,
  settleGesture,
  visibleFiscalFields,
  type CodesDraft,
  type FieldIssue,
  type FiscalGesture,
} from "./fiscal-view";

const HOLD_MS = rosMotion.duration.hold * 1000;

/** A recusa que diz que a lista na tela esta velha: a lista rele. */
const STALE_LIST_CODES = new Set([
  "FISCAL_CATEGORY_NOT_FOUND",
  "FISCAL_CODES_CONFLICT",
]);

type Filter = "all" | "pending";

type RowNotice = {
  categoryId: string;
  tone: "ok" | "info" | "error";
  text: string;
};

type Flash = { categoryId: string; fields: ReadonlySet<ProductFiscalField> };

type SaveVariables = {
  categoryId: string;
  body: FiscalCodesBody;
  changed: ProductFiscalField[];
  confirming: boolean;
};

type Props = {
  token: string;
  list: FiscalCodesList;
  canManage: boolean;
  /** "Abrir categoria" do que falta: abre a edicao desta linha. */
  openRequest: { categoryId: string; nonce: number } | null;
  headingRef?: Ref<HTMLHeadingElement>;
};

/**
 * OS CODIGOS POR CATEGORIA (D7), com edicao no lugar.
 *
 * A linha vira formulario onde esta; ao salvar ela volta a ser linha e os
 * campos que mudaram acendem no proprio lugar, um apos o outro (a
 * confirmacao e o campo, nunca um aviso flutuante). A sugestao do MaWall
 * fica marcada "a confirmar pelo contador" ate alguem gravar — e "Confirmar"
 * grava os mesmos codigos, que e exatamente o que o servidor conta como
 * confirmado.
 *
 * O PUT e o conjunto INTEIRO: o corpo leva os codigos e parametros, inclusive os que
 * o regime nao mostra, para nunca apagar o que a tela nao exibe.
 */
export function FiscalCodesTable({
  token,
  list,
  canManage,
  openRequest,
  headingRef,
}: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const baseId = useId();
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<CodesDraft>(() => codesDraft(null));
  const [errors, setErrors] = useState<Map<string, FieldIssue>>(new Map());
  const [notice, setNotice] = useState<RowNotice | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [saveState, setSaveState] = useState<ButtonActionState>("idle");
  const gesture = useRef<FiscalGesture | null>(null);
  // A resposta chega depois do render que a pediu: a linha aberta AGORA e a
  // que decide se a resposta fecha a edicao ou mostra os campos recusados.
  const editingRef = useRef(editing);
  editingRef.current = editing;
  // "Abrir" pedido com a confirmacao de uma linha fechada no ar: a linha
  // abre quando a resposta chegar, em vez de o clique sumir calado.
  const queued = useRef<string | null>(null);

  const fields = visibleFiscalFields(list.taxRegime);
  const required = new Set(requiredFiscalFields(list.taxRegime));
  const rows =
    filter === "pending"
      ? pendingCategories(
          list.categories,
          list.taxRegime,
          new Set(
            [editing, flash?.categoryId].filter(
              (id): id is string => typeof id === "string",
            ),
          ),
        )
      : list.categories;
  const editingRow = editing
    ? (list.categories.find((row) => row.categoryId === editing) ?? null)
    : null;
  // O rascunho aberto tem algo que a pessoa digitou e nao gravou.
  const dirty = editingRow
    ? changedCodeFields(editingRow.codes, draft, FISCAL_CODE_FIELDS).length > 0
    : false;
  useFiscalLocalDraft("categories", canManage && dirty);

  function startEdit(row: FiscalCategoryRow) {
    setEditing(row.categoryId);
    setDraft(codesDraft(row.codes));
    setErrors(
      new Map((row.taxIssues ?? []).map((issue) => [issue.field, issue])),
    );
    setNotice(null);
    setSaveState("idle");
  }

  // "Abrir Bebidas" no que falta: a linha abre em edicao, a vista e com foco.
  // So o pedido NOVO abre (a lista relida nao reabre a mesma linha): a lista,
  // a permissao e o rascunho entram pela referencia, nao pela dependencia.
  // Com OUTRA linha aberta e digitada (ou salvando), o pedido nao troca a
  // edicao: a tela leva a pessoa a linha aberta e diz por que — o rascunho
  // nunca some calado, e a recusa que voltar ainda acha os campos. Com a
  // confirmacao de uma linha FECHADA no ar, a pedida abre quando ela voltar.
  const latest = useRef({ list, canManage, dirty, pending: false, t });
  useEffect(() => {
    if (!openRequest) return;
    const { list: current, canManage: allowed, ...now } = latest.current;
    const row = current.categories.find(
      (category) => category.categoryId === openRequest.categoryId,
    );
    if (!row) return;
    setFilter("all");
    const open = editingRef.current;
    // A pedida ja esta aberta: so leva ate ela, sem aviso (nenhuma outra
    // foi pedida, mesmo com o salvar dela no ar).
    const other = open !== null && open !== row.categoryId;
    const hold = other && (now.pending || now.dirty);
    const targetId = hold && open !== null ? open : row.categoryId;
    if (hold && open !== null) {
      setNotice({
        categoryId: open,
        tone: "info",
        text: now.t("fiscal.codes.finishFirst"),
      });
    } else if (allowed && open === null && now.pending) {
      queued.current = row.categoryId;
    } else if (allowed && open !== row.categoryId) {
      queued.current = null;
      setEditing(row.categoryId);
      setDraft(codesDraft(row.codes));
      setErrors(
        new Map((row.taxIssues ?? []).map((issue) => [issue.field, issue])),
      );
      setNotice(null);
      setSaveState("idle");
    }
    return revealRow(`${baseId}-row-${targetId}`);
  }, [openRequest, baseId]);

  // A linha aberta saiu da lista (apagada no cardapio e relida): a edicao
  // fecha, e as outras linhas voltam a oferecer Editar e Confirmar.
  useEffect(() => {
    if (
      editing !== null &&
      !list.categories.some((row) => row.categoryId === editing)
    ) {
      setEditing(null);
      setErrors(new Map());
    }
  }, [editing, list.categories]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(
      () => setFlash(null),
      HOLD_MS + fields.length * rosMotion.stagger * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [flash, fields.length]);

  useEffect(() => {
    if (saveState !== "success") return;
    const timer = window.setTimeout(() => setSaveState("idle"), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  const save = useMutation({
    mutationFn: (variables: SaveVariables) =>
      putCategoryFiscalCodes(
        token,
        variables.categoryId,
        variables.body,
        gestureKeyFor(
          gesture,
          "category",
          { categoryId: variables.categoryId, body: variables.body },
          fiscalGestureKey,
        ),
      ),
    onMutate: () => setSaveState("loading"),
    onSuccess: (result, variables) => {
      settleGesture(gesture, null);
      queryClient.setQueryData<FiscalCodesList>(
        FISCAL_QUERY_KEYS.codes,
        (old) =>
          old
            ? {
                ...old,
                categories: old.categories.map((row) =>
                  row.categoryId === result.categoryId
                    ? {
                        ...row,
                        codes: result.codes,
                        source: result.source,
                        confirmedAt: result.confirmedAt,
                        toConfirm: result.toConfirm,
                        updatedAt: result.updatedAt,
                      }
                    : row,
                ),
              }
            : old,
      );
      // O produto herda campo a campo: a prontidao e os produtos releem.
      void queryClient.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.root });
      // So a linha gravada volta a ser linha: um rascunho aberto em OUTRA
      // linha nunca some por causa desta resposta.
      if (editingRef.current === variables.categoryId) {
        setEditing(null);
        setErrors(new Map());
      }
      setSaveState("success");
      const lit =
        variables.changed.length > 0
          ? variables.changed
          : result.action === "UNCHANGED"
            ? []
            : fields;
      setFlash({ categoryId: result.categoryId, fields: new Set(lit) });
      setNotice({
        categoryId: result.categoryId,
        tone: "ok",
        text:
          result.action === "UNCHANGED"
            ? t("fiscal.codes.unchanged")
            : variables.confirming
              ? t("fiscal.codes.confirmed")
              : t("fiscal.codes.saved"),
      });
    },
    onError: (error, variables) => {
      // Recusa nomeada fecha o gesto; rede/timeout (e o "ainda gravando" do
      // kernel) mantem a chave.
      settleGesture(gesture, error);
      setSaveState("idle");
      const code = serverErrorCode(error);
      if (code !== null && STALE_LIST_CODES.has(code)) {
        // A categoria sumiu ou mudou por outro caminho: a lista rele, como
        // o aviso promete.
        void queryClient.invalidateQueries({
          queryKey: FISCAL_QUERY_KEYS.codes,
        });
      }
      const issues = serverFieldErrors(error);
      const open = editingRef.current;
      if (open === variables.categoryId) {
        setErrors(issues);
      } else if (issues.size > 0 && (open === null || !latest.current.dirty)) {
        // A confirmacao de uma linha fechada que o servidor recusou: abre a
        // linha para mostrar o campo (so por cima de um rascunho intocado).
        const row = list.categories.find(
          (category) => category.categoryId === variables.categoryId,
        );
        if (row) {
          setEditing(row.categoryId);
          setDraft(codesDraft(row.codes));
          setErrors(issues);
        }
      }
      setNotice({
        categoryId: variables.categoryId,
        tone: "error",
        text:
          issues.size > 0
            ? t("fiscal.codes.invalid")
            : fiscalErrorMessage(error, t, t("fiscal.codes.failed")),
      });
    },
  });

  latest.current = { list, canManage, dirty, pending: save.isPending, t };

  // A confirmacao que segurava o "Abrir" respondeu: a linha pedida abre, a
  // menos que a resposta tenha aberto outra (a recusa mostra o campo).
  useEffect(() => {
    if (save.isPending) return;
    const id = queued.current;
    queued.current = null;
    if (id === null || editingRef.current !== null) return;
    const { list: current, canManage: allowed } = latest.current;
    const row = current.categories.find((item) => item.categoryId === id);
    if (!row || !allowed) return;
    setEditing(row.categoryId);
    setDraft(codesDraft(row.codes));
    setErrors(new Map());
    return revealRow(`${baseId}-row-${row.categoryId}`);
  }, [save.isPending, baseId]);

  function submit(event: FormEvent, row: FiscalCategoryRow) {
    event.preventDefault();
    if (save.isPending) return;
    save.mutate({
      categoryId: row.categoryId,
      body: codesBody(draft, FISCAL_CODE_FIELDS),
      changed: changedCodeFields(row.codes, draft, FISCAL_CODE_FIELDS),
      confirming: row.toConfirm,
    });
  }

  function confirm(row: FiscalCategoryRow) {
    if (save.isPending || !row.codes) return;
    save.mutate({
      categoryId: row.categoryId,
      body: codesBody(codesDraft(row.codes), FISCAL_CODE_FIELDS),
      changed: [],
      confirming: true,
    });
  }

  const rowNotice = (categoryId: string) =>
    notice && notice.categoryId === categoryId ? (
      <p
        className={`fsc-notice is-${notice.tone}`}
        role={notice.tone === "error" ? "alert" : "status"}
      >
        {notice.text}
      </p>
    ) : null;

  return (
    <section className="fsc-card fsc-codes" aria-labelledby={`${baseId}-title`}>
      <header className="fsc-section-head">
        <span className="fsc-section-icon" aria-hidden="true">
          <Tags size={18} />
        </span>
        <div>
          <h3 id={`${baseId}-title`} ref={headingRef} tabIndex={-1}>
            {t("fiscal.codes.title")}
          </h3>
          <p>{t("fiscal.codes.intro")}</p>
          <p className="fsc-muted">
            {t("fiscal.codes.regime", {
              fields: [...required]
                .map((field) => t(`fiscal.fields.${field}`))
                .join(", "),
            })}
          </p>
        </div>
      </header>

      <div
        className="fsc-segment is-filter"
        role="group"
        aria-label={t("fiscal.codes.filterLabel")}
      >
        {(["all", "pending"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={filter === option}
            className={`fsc-segment__option ${filter === option ? "is-on" : ""}`}
            onClick={() => setFilter(option)}
          >
            {t(`fiscal.codes.filter.${option}`)}
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="fsc-empty">
          {list.categories.length === 0
            ? t("fiscal.codes.empty")
            : t("fiscal.codes.emptyPending")}
        </p>
      ) : (
        <div className="fsc-table-wrap">
          <table className="fsc-table">
            <thead>
              <tr>
                <th scope="col">{t("fiscal.codes.category")}</th>
                {fields.map((field) => (
                  <th scope="col" key={field}>
                    {t(`fiscal.fields.${field}`)}
                  </th>
                ))}
                <th scope="col">{t("fiscal.codes.status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("fiscal.codes.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const status = categoryStatus(row, list.taxRegime);
                const lit =
                  flash && flash.categoryId === row.categoryId
                    ? flash.fields
                    : null;
                if (editing === row.categoryId) {
                  return (
                    <tr
                      key={row.categoryId}
                      id={`${baseId}-row-${row.categoryId}`}
                      className="fsc-row is-editing"
                    >
                      <td colSpan={fields.length + 3}>
                        <form
                          className="fsc-editor"
                          onSubmit={(event) => submit(event, row)}
                          noValidate
                        >
                          <div className="fsc-editor__head">
                            <strong>{row.name}</strong>
                            <small>
                              {t("fiscal.codes.products", {
                                count: row.productCount,
                              })}
                            </small>
                          </div>
                          <FiscalCodeFields
                            idPrefix={`${baseId}-${row.categoryId}`}
                            fields={fields}
                            draft={draft}
                            errors={errors}
                            onChange={(field, value) => {
                              setDraft((current) => ({
                                ...current,
                                [field]: value,
                              }));
                              setErrors((current) => {
                                if (!current.has(field)) return current;
                                const next = new Map(current);
                                next.delete(field);
                                return next;
                              });
                            }}
                          />
                          <div className="fsc-editor__actions">
                            <Button
                              type="submit"
                              variant="primary"
                              className="fsc-cta"
                              state={
                                saveState === "success" ? "idle" : saveState
                              }
                            >
                              {t("fiscal.codes.save")}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              className="fsc-cta"
                              onClick={() => {
                                setEditing(null);
                                setErrors(new Map());
                                setNotice(null);
                              }}
                            >
                              {t("fiscal.codes.cancel")}
                            </Button>
                            {rowNotice(row.categoryId)}
                          </div>
                        </form>
                      </td>
                    </tr>
                  );
                }
                return (
                  <tr
                    key={row.categoryId}
                    id={`${baseId}-row-${row.categoryId}`}
                    className={`fsc-row is-${status}`}
                  >
                    <th scope="row" className="fsc-row__name">
                      <strong>{row.name}</strong>
                      <small>
                        {t("fiscal.codes.products", {
                          count: row.productCount,
                        })}
                        {row.isActive ? "" : ` · ${t("fiscal.codes.inactive")}`}
                      </small>
                    </th>
                    {fields.map((field, index) => {
                      const value =
                        row.codes?.[field as keyof typeof row.codes];
                      const empty = value === null || value === undefined;
                      return (
                        <td
                          key={field}
                          data-label={t(`fiscal.fields.${field}`)}
                          className={[
                            "fsc-cell",
                            empty && required.has(field) ? "is-gap" : "",
                            lit?.has(field) ? "is-confirmed" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          style={
                            { "--fsc-i": cascadeIndex(index) } as CSSProperties
                          }
                        >
                          <span className="fsc-cell__value">
                            {empty ? "—" : String(value)}
                          </span>
                          {lit?.has(field) ? (
                            <span className="fsc-cell__tick" aria-hidden="true">
                              <Check size={12} />
                            </span>
                          ) : null}
                        </td>
                      );
                    })}
                    <td
                      className="fsc-cell is-status"
                      data-label={t("fiscal.codes.status")}
                    >
                      <span className={`fsc-badge is-${status}`}>
                        {t(`fiscal.codes.states.${status}`)}
                      </span>
                      {row.taxIssues?.length ? (
                        <small className="fsc-cell__note">
                          {t("fiscal.tax.reviewFields", {
                            fields: [
                              ...new Set(
                                row.taxIssues.map((issue) =>
                                  t(`fiscal.fields.${issue.field}`),
                                ),
                              ),
                            ].join(", "),
                          })}
                        </small>
                      ) : null}
                      {row.source === "SUGGESTED" && row.toConfirm ? (
                        <small className="fsc-cell__note">
                          {t("fiscal.codes.suggested")}
                        </small>
                      ) : null}
                    </td>
                    <td className="fsc-row__actions">
                      {/* Uma linha em edicao por vez: enquanto uma esta
                          aberta, as outras nao oferecem Editar/Confirmar —
                          trocar de linha apagaria o rascunho sem aviso. Com
                          um salvar no ar, os botoes esperam a resposta. */}
                      {canManage && editing === null ? (
                        <span className="fsc-row__buttons">
                          {row.toConfirm ? (
                            <button
                              type="button"
                              className="fsc-btn is-confirm"
                              disabled={save.isPending}
                              aria-label={t("fiscal.codes.confirmAria", {
                                name: row.name,
                              })}
                              onClick={() => confirm(row)}
                            >
                              <Check size={15} aria-hidden="true" />
                              {t("fiscal.codes.confirm")}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="fsc-btn"
                            disabled={save.isPending}
                            aria-label={t("fiscal.codes.editAria", {
                              name: row.name,
                            })}
                            onClick={() => startEdit(row)}
                          >
                            <Pencil size={15} aria-hidden="true" />
                            {t("fiscal.codes.edit")}
                          </button>
                        </span>
                      ) : null}
                      {rowNotice(row.categoryId)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Rola ate a linha e poe o foco no primeiro controle dela que responde. */
function revealRow(rowId: string): () => void {
  // A linha so existe depois do render da edicao.
  const frame = window.requestAnimationFrame(() => {
    const target = document.getElementById(rowId);
    target?.scrollIntoView?.({ block: "center", behavior: smoothScroll() });
    target
      ?.querySelector<HTMLElement>(
        "input:not(:disabled), select:not(:disabled), button:not(:disabled)",
      )
      ?.focus({ preventScroll: true });
  });
  return () => window.cancelAnimationFrame(frame);
}

function smoothScroll(): ScrollBehavior {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
}
