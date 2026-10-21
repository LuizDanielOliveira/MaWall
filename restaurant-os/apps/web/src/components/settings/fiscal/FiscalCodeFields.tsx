import { useEffect, useRef, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { ProductFiscalField } from "../../../lib/fiscal-api";
import {
  FISCAL_RATE_FIELDS,
  FISCAL_TAX_FIELDS,
} from "../../../lib/fiscal-tax-fields";
import {
  cascadeIndex,
  CSOSN_OPTIONS,
  CST_ICMS_OPTIONS,
  ORIGIN_OPTIONS,
  type CodesDraft,
  type FieldIssue,
} from "./fiscal-view";

/**
 * OS CAMPOS DE CODIGO FISCAL, um so desenho para a categoria (edicao no
 * lugar da tabela), para as taxas que saem como item e para o produto.
 *
 * CSOSN, CST do ICMS e origem sao listas fechadas: escolher na lista e
 * melhor que digitar e levar a recusa depois. O resto e texto com teclado
 * numerico onde o codigo e so numero. Fonte de 16 px (o iPhone nao amplia
 * a pagina no foco) e alvo de 44 px vem da folha.
 *
 * `placeholders` mostra o que o produto herda quando o campo fica vazio. A
 * confirmacao de que gravou acende o VALOR gravado, na linha da tabela e na
 * ficha do produto, nunca num aviso flutuante.
 */

const NUMERIC_FIELDS = new Set<ProductFiscalField>([
  "ncm",
  "cfop",
  "cest",
  "cClassTrib",
  "cstIbsCbs",
  "gtin",
]);

const MAX_LENGTH: Partial<Record<ProductFiscalField, number>> = {
  ncm: 10,
  cfop: 5,
  cest: 9,
  unit: 6,
  cClassTrib: 6,
  cstIbsCbs: 3,
  gtin: 14,
  icmsBenefitCode: 10,
  pisCst: 2,
  cofinsCst: 2,
};

type Props = {
  idPrefix: string;
  fields: readonly ProductFiscalField[];
  draft: CodesDraft;
  onChange: (field: ProductFiscalField, value: string) => void;
  errors?: ReadonlyMap<string, FieldIssue>;
  disabled?: boolean;
  placeholders?: Partial<Record<ProductFiscalField, string>>;
};

export function FiscalCodeFields({
  idPrefix,
  fields,
  draft,
  onChange,
  errors,
  disabled = false,
  placeholders,
}: Props) {
  const { t } = useTranslation();
  const taxEditor = useRef<HTMLDetailsElement>(null);
  const taxErrorKey = FISCAL_TAX_FIELDS.flatMap((field) => {
    const issue = errors?.get(field);
    return issue ? [`${field}:${issue.reason}`] : [];
  }).join("|");
  useEffect(() => {
    // Reveal new errors without collapsing the field on its first keystroke.
    // The user continues to control the native details disclosure afterward.
    if (taxErrorKey && taxEditor.current) taxEditor.current.open = true;
  }, [taxErrorKey]);
  const reasonText = (reason: string) =>
    t(`fiscal.reasons.${reason}`, {
      defaultValue: t("fiscal.reasons.generic"),
    });

  const renderField = (field: ProductFiscalField, index: number) => {
    const id = `${idPrefix}-${field}`;
    const issue = errors?.get(field);
    const hintId = `${id}-hint`;
    const placeholder = placeholders?.[field];
    const classes = ["fsc-field", "is-code", issue ? "is-invalid" : ""]
      .filter(Boolean)
      .join(" ");
    const common = {
      id,
      disabled,
      "aria-invalid": issue ? true : undefined,
      "aria-describedby": hintId,
    } as const;
    return (
      <div
        key={field}
        className={classes}
        style={{ "--fsc-i": cascadeIndex(index) } as CSSProperties}
      >
        <label className="fsc-field__label" htmlFor={id}>
          {t(`fiscal.fields.${field}`)}
        </label>
        {field === "pisCofinsBaseMode" ? (
          <select
            {...common}
            value={draft[field] ?? ""}
            onChange={(event) => onChange(field, event.target.value)}
          >
            <option value="">{placeholder ?? t("fiscal.choose")}</option>
            <option value="NET_OF_ICMS">{t("fiscal.tax.netOfIcms")}</option>
            <option value="NET_OF_ICMS_FCP">
              {t("fiscal.tax.netOfIcmsFcp")}
            </option>
            <option value="GROSS">{t("fiscal.tax.gross")}</option>
          </select>
        ) : field === "csosn" || field === "cstIcms" || field === "origin" ? (
          <select
            {...common}
            value={draft[field] ?? ""}
            onChange={(event) => onChange(field, event.target.value)}
          >
            <option value="">{placeholder ?? t("fiscal.choose")}</option>
            {field !== "origin" &&
            draft[field] &&
            !(field === "csosn" ? CSOSN_OPTIONS : CST_ICMS_OPTIONS).some(
              (code) => code === draft[field],
            ) ? (
              <option value={draft[field]} disabled>
                {draft[field]} — {t("fiscal.tax.invalidNfce")}
              </option>
            ) : null}
            {field === "origin"
              ? ORIGIN_OPTIONS.map((origin) => (
                  <option key={origin} value={String(origin)}>
                    {t(`fiscal.origins.${origin}`)}
                  </option>
                ))
              : (field === "csosn" ? CSOSN_OPTIONS : CST_ICMS_OPTIONS).map(
                  (code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ),
                )}
          </select>
        ) : (
          <input
            {...common}
            type="text"
            value={draft[field] ?? ""}
            placeholder={placeholder}
            inputMode={
              FISCAL_RATE_FIELDS.has(field)
                ? "decimal"
                : NUMERIC_FIELDS.has(field) ||
                    field === "pisCst" ||
                    field === "cofinsCst"
                  ? "numeric"
                  : "text"
            }
            autoComplete="off"
            spellCheck={false}
            maxLength={FISCAL_RATE_FIELDS.has(field) ? 8 : MAX_LENGTH[field]}
            onChange={(event) => onChange(field, event.target.value)}
          />
        )}
        <small id={hintId} className="fsc-field__hint">
          {issue ? reasonText(issue.reason) : t(`fiscal.hints.${field}`)}
        </small>
      </div>
    );
  };
  const taxGroups: { label: string; fields: readonly ProductFiscalField[] }[] =
    [
      {
        label: "ICMS",
        fields: [
          "icmsRate",
          "icmsBaseReduction",
          "fcpRate",
          "fcpBaseReduction",
          "icmsBenefitCode",
        ],
      },
      {
        label: "PIS / COFINS",
        fields: [
          "pisCst",
          "pisRate",
          "cofinsCst",
          "cofinsRate",
          "pisCofinsBaseMode",
        ],
      },
      {
        label: "IBS / CBS",
        fields: [
          "ibsUfRate",
          "ibsMunRate",
          "cbsRate",
          "ibsReduction",
          "cbsReduction",
        ],
      },
    ];
  return (
    <>
      <div className="fsc-codes-grid">
        {fields
          .filter(
            (field) =>
              !FISCAL_TAX_FIELDS.some((taxField) => taxField === field),
          )
          .map(renderField)}
      </div>
      <details className="fsc-tax-editor" ref={taxEditor}>
        <summary>{t("fiscal.tax.title")}</summary>
        <p className="fsc-muted">{t("fiscal.tax.hint")}</p>
        {taxGroups.map((group) => (
          <fieldset className="fsc-tax-editor__group" key={group.label}>
            <legend>{group.label}</legend>
            <div className="fsc-codes-grid">
              {group.fields.map(renderField)}
            </div>
          </fieldset>
        ))}
      </details>
    </>
  );
}
