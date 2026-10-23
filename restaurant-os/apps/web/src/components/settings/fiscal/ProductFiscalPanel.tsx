import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ReceiptText, Undo2 } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  clearProductFiscalCodes,
  FISCAL_CODE_FIELDS,
  fiscalGestureKey,
  putProductFiscalCodes,
  readProductFiscalCodes,
  type FiscalProductDetail,
  type FiscalCodesBody,
  type ProductFiscalField,
} from "../../../lib/fiscal-api";
import { rosMotion } from "../../../ui/use-surface-presence";
import { Button, type ButtonActionState } from "../../../ui/components/Button";
import { FiscalCodeFields } from "./FiscalCodeFields";
import {
  cascadeIndex,
  changedCodeFields,
  codesBody,
  codesDraft,
  FISCAL_QUERY_KEYS,
  fiscalErrorMessage,
  gestureKeyFor,
  productFieldOrigin,
  serverFieldErrors,
  settleGesture,
  visibleFiscalFields,
  type CodesDraft,
  type FieldIssue,
  type FiscalGesture,
} from "./fiscal-view";
import "./fiscal.css";
import { useMenuEditorGuard, useMenuNavigation } from "../../menu/menu-navigation";

const PRODUCT_FIELDS = [...FISCAL_CODE_FIELDS, "gtin"] as const;
const HOLD_MS = rosMotion.duration.hold * 1000;

type Notice = { tone: "ok" | "error"; text: string } | null;

type Props = {
  token: string;
  productId: string;
  canManage: boolean;
  expanded?: boolean;
};

/**
 * O PAINEL FISCAL DO PRODUTO, no inspetor do cardapio (D7).
 *
 * O produto herda da categoria campo a campo; aqui ele mostra o que a nota
 * leva e DE ONDE vem cada codigo ("de Bebidas", "proprio", "falta"). Editar
 * e preencher so a excecao: o campo vazio mostra o herdado como dica e
 * continua herdando. "Voltar a herdar tudo" apaga a excecao inteira.
 *
 * Nasce recolhido e so le o servidor quando abre: o inspetor responde
 * "posso vender", e a nota e outra pergunta (o mesmo motivo da ficha
 * tecnica). Chega por `import()` com o texto fiscal junto
 * (`fiscal-locale.ts`), so para quem pode ver configuracoes.
 */
export function ProductFiscalPanel({ token, productId, canManage, expanded = false }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const baseId = useId();
  const [open, setOpen] = useState(expanded);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<CodesDraft>(() => codesDraft(null));
  const [errors, setErrors] = useState<Map<string, FieldIssue>>(new Map());
  const [notice, setNotice] = useState<Notice>(null);
  const [lit, setLit] = useState<ReadonlySet<ProductFiscalField>>(new Set());
  const [saveState, setSaveState] = useState<ButtonActionState>("idle");
  const gesture = useRef<FiscalGesture | null>(null);

  const query = useQuery({
    queryKey: FISCAL_QUERY_KEYS.product(productId),
    queryFn: ({ signal }) => readProductFiscalCodes(token, productId, signal),
    enabled: open,
  });
  const detail = query.data ?? null;

  useEffect(() => {
    if (lit.size === 0) return;
    const timer = window.setTimeout(() => setLit(new Set()), HOLD_MS + 400);
    return () => window.clearTimeout(timer);
  }, [lit]);

  useEffect(() => {
    if (saveState !== "success") return;
    const timer = window.setTimeout(() => setSaveState("idle"), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  function settle(
    result: FiscalProductDetail,
    text: string,
    changed: ProductFiscalField[],
  ) {
    queryClient.setQueryData(FISCAL_QUERY_KEYS.product(productId), result);
    // A tabela por categoria e a prontidao contam este produto.
    void queryClient.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.codes });
    void queryClient.invalidateQueries({
      queryKey: FISCAL_QUERY_KEYS.readiness,
    });
    settleGesture(gesture, null);
    setEditing(false);
    setErrors(new Map());
    setLit(new Set(changed));
    setSaveState("success");
    setNotice({ tone: "ok", text });
  }

  function fail(error: unknown) {
    // Recusa nomeada fecha o gesto; timeout e "ainda gravando" mantem a chave.
    settleGesture(gesture, error);
    setSaveState("idle");
    const issues = serverFieldErrors(error);
    setErrors(issues);
    setNotice({
      tone: "error",
      text:
        issues.size > 0
          ? t("fiscal.product.invalid")
          : fiscalErrorMessage(error, t, t("fiscal.product.failed")),
    });
  }

  const save = useMutation({
    mutationFn: (variables: {
      body: FiscalCodesBody;
      changed: ProductFiscalField[];
    }) =>
      putProductFiscalCodes(
        token,
        productId,
        variables.body,
        gestureKeyFor(gesture, "product", variables.body, fiscalGestureKey),
      ),
    onMutate: () => setSaveState("loading"),
    onSuccess: (result, variables) =>
      settle(result, t("fiscal.product.saved"), variables.changed),
    onError: fail,
  });

  const clear = useMutation({
    mutationFn: () =>
      clearProductFiscalCodes(
        token,
        productId,
        gestureKeyFor(gesture, "product-clear", null, fiscalGestureKey),
      ),
    onSuccess: (result) =>
      settle(
        result,
        t("fiscal.product.cleared"),
        result.inherited as ProductFiscalField[],
      ),
    onError: fail,
  });

  const navigate = useMenuNavigation();
  useMenuEditorGuard(editing && changedCodeFields(detail?.own ?? null, draft, PRODUCT_FIELDS).length > 0, save.isPending || clear.isPending);

  const shown: ProductFiscalField[] = detail
    ? [...visibleFiscalFields(detail.taxRegime), "gtin"]
    : [];
  const categoryName = detail?.category?.name ?? null;

  const summary = !detail
    ? null
    : detail.taxIssues?.length
      ? t("fiscal.tax.reviewFields", {
          fields: [
            ...new Set(
              detail.taxIssues.map((issue) =>
                t(`fiscal.fields.${issue.field}`),
              ),
            ),
          ].join(", "),
        })
      : detail.missing.length > 0
        ? t("fiscal.product.summary.missing", { count: detail.missing.length })
        : detail.own
          ? t("fiscal.product.summary.own")
          : categoryName
            ? t("fiscal.product.summary.inherits", { category: categoryName })
            : t("fiscal.product.summary.noCategory");

  function startEdit() {
    if (!detail || clear.isPending) return;
    setDraft(codesDraft(detail.own));
    setErrors(
      new Map((detail.taxIssues ?? []).map((issue) => [issue.field, issue])),
    );
    setNotice(null);
    setSaveState("idle");
    setEditing(true);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!detail || save.isPending) return;
    save.mutate({
      body: codesBody(draft, PRODUCT_FIELDS),
      changed: changedCodeFields(detail.own, draft, PRODUCT_FIELDS),
    });
  }

  function inheritAll() {
    if (clear.isPending) return;
    clear.mutate();
  }

  const placeholders: Partial<Record<ProductFiscalField, string>> = {};
  if (detail?.category?.codes) {
    for (const field of FISCAL_CODE_FIELDS) {
      const value = detail.category.codes[field];
      if (value !== null && value !== undefined) {
        placeholders[field] = t("fiscal.product.inheritPlaceholder", {
          value: String(value),
        });
      }
    }
  }

  return (
    <section
      className={`mw-inspector__block fsc-product ${open ? "is-open" : ""}`}
      aria-labelledby={`${baseId}-title`}
    >
      <h4 id={`${baseId}-title`} className="fsc-product__heading">
        <button
          type="button"
          className="fsc-product__toggle"
          aria-expanded={open}
          aria-controls={`${baseId}-body`}
          onClick={() => setOpen((value) => !value)}
        >
          <ReceiptText size={15} aria-hidden="true" />
          <span>{t("fiscal.product.title")}</span>
          {summary ? (
            <small className={detail?.missing.length ? "is-gap" : ""}>
              {summary}
            </small>
          ) : (
            <small>{t("fiscal.product.open")}</small>
          )}
          <ChevronDown
            size={15}
            aria-hidden="true"
            className="fsc-product__chevron"
          />
        </button>
      </h4>

      {open ? (
        <div id={`${baseId}-body`} className="fsc-product__body">
          {query.isError && !detail ? (
            <div className="fsc-product__state" role="status">
              <p>
                {fiscalErrorMessage(
                  query.error,
                  t,
                  t("fiscal.product.loadFailed"),
                )}
              </p>
              <button
                type="button"
                className="fsc-link"
                onClick={() => void query.refetch()}
              >
                {t("fiscal.product.retry")}
              </button>
            </div>
          ) : !detail ? (
            <p className="fsc-muted" aria-busy="true">
              {t("fiscal.product.loading")}
            </p>
          ) : editing ? (
            <form
              className="fsc-editor is-product"
              onSubmit={submit}
              noValidate
            >
              <p className="fsc-muted">{t("fiscal.product.intro")}</p>
              <FiscalCodeFields
                idPrefix={`${baseId}-edit`}
                fields={shown}
                draft={draft}
                errors={errors}
                placeholders={placeholders}
                onChange={(field, value) => {
                  setDraft((current) => ({ ...current, [field]: value }));
                  setNotice(null);
                  // Corrigir o campo apaga a marca da recusa dele.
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
                  state={saveState}
                >
                  {t("fiscal.product.save")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="fsc-cta"
                  onClick={() => navigate(() => {
                    setEditing(false);
                    setErrors(new Map());
                    setNotice(null);
                  })}
                >
                  {t("fiscal.product.cancel")}
                </Button>
              </div>
            </form>
          ) : (
            <>
              {detail.toConfirm ? (
                <span className="fsc-badge is-toConfirm">
                  {t("fiscal.product.toConfirm")}
                </span>
              ) : null}
              <dl className="fsc-product__codes">
                {shown.map((field, index) => {
                  const origin = productFieldOrigin(detail, field);
                  const value = detail.effective[field];
                  return (
                    <div
                      key={field}
                      className={[
                        "fsc-product__code",
                        `is-${origin}`,
                        lit.has(field) ? "is-confirmed" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={
                        { "--fsc-i": cascadeIndex(index) } as CSSProperties
                      }
                    >
                      <dt>{t(`fiscal.fields.${field}`)}</dt>
                      <dd>
                        <span className="fsc-cell__value">
                          {value === null || value === undefined
                            ? "—"
                            : String(value)}
                        </span>
                        <span className={`fsc-origin is-${origin}`}>
                          {origin === "inherited"
                            ? t("fiscal.product.origin.inherited", {
                                category: categoryName ?? "",
                              })
                            : t(`fiscal.product.origin.${origin}`)}
                        </span>
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {canManage ? (
                <div className="fsc-editor__actions">
                  {/* Com "Voltar a herdar tudo" no ar, Editar espera: a
                      resposta fecha a edicao, e o rascunho viria do proprio
                      antigo. */}
                  <Button
                    variant="secondary"
                    className="fsc-cta"
                    disabled={clear.isPending}
                    onClick={startEdit}
                  >
                    {t("fiscal.product.edit")}
                  </Button>
                  {detail.own ? (
                    <Button
                      variant="ghost"
                      className="fsc-cta"
                      iconLeft={<Undo2 size={15} aria-hidden="true" />}
                      loading={clear.isPending}
                      onClick={inheritAll}
                    >
                      {t("fiscal.product.clear")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          {notice ? (
            <p
              className={`fsc-notice is-${notice.tone}`}
              role={notice.tone === "error" ? "alert" : "status"}
            >
              {notice.text}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
