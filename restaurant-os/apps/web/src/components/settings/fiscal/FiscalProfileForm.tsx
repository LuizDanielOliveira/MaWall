import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Building2, MapPin } from "lucide-react";
import { TopicHelp } from "../sections/TopicHelp";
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
  fiscalGestureKey,
  lookupFiscalPostalCode,
  lookupFiscalCompany,
  updateFiscalProfile,
  type FiscalPostalCodeAddress,
  type FiscalProfile,
  type FiscalProfilePatch,
  type ProductFiscalField,
} from "../../../lib/fiscal-api";
import { rosMotion } from "../../../ui/use-surface-presence";
import { Button, type ButtonActionState } from "../../../ui/components/Button";
import { FiscalCodeFields } from "./FiscalCodeFields";
import { useFiscalLocalDraft } from "./fiscal-local-draft";
import {
  applyPostalAddress,
  cascadeIndex,
  ENABLED_LOCKED_FIELDS,
  FISCAL_QUERY_KEYS,
  fiscalErrorMessage,
  formatCnpj,
  formatPostalCode,
  gestureKeyFor,
  NON_PRODUCT_LINE_MODES,
  NON_PRODUCT_LINES,
  onlyDigits,
  profileDraft,
  profilePatch,
  rebaseProfileDraft,
  serverFieldErrors,
  settleGesture,
  TAX_REGIMES,
  visibleFiscalFields,
  type FieldIssue,
  type FiscalGesture,
  type ProfileDraft,
  type ProfileTextField,
} from "./fiscal-view";

/** Os campos com dica escrita no catalogo (os outros mostram so o rotulo). */
const HINTED = new Set<string>([
  "cnpj",
  "stateRegistration",
  "taxRegime",
  "tradeName",
  "addressPostalCode",
  "addressComplement",
  "cityIbgeCode",
  "nfceSeries",
]);

const HOLD_MS = rosMotion.duration.hold * 1000;

type Notice = { tone: "ok" | "info" | "error"; text: string } | null;
type PostalState =
  | { phase: "idle" }
  | { phase: "searching" }
  | { phase: "found"; ibgeMissing: boolean }
  | { phase: "error"; text: string };

type Props = {
  token: string;
  profile: FiscalProfile;
  canManage: boolean;
  /** Recebe o foco quando "o que falta" manda completar o emitente. */
  headingRef?: Ref<HTMLHeadingElement>;
  linesRef?: Ref<HTMLFieldSetElement>;
};

/**
 * OS DADOS DA EMPRESA (o emitente da nota), salvos aos poucos.
 *
 * O CEP preenche rua, bairro, cidade, UF e o codigo IBGE do municipio — o
 * numero que ninguem sabe de cabeca e que a SEFAZ exige —, e cada campo
 * preenchido acende no lugar, em fila. Sem codigo IBGE na resposta, a tela
 * pede para conferir a cidade em vez de gravar um municipio inventado.
 *
 * Salvar manda so o que mudou (`profilePatch`), com a chave do gesto. A
 * recusa volta ao campo que ela aponta; o aviso geral cabe em duas linhas,
 * no rodape do proprio formulario. Nada aqui liga a nota.
 */
export function FiscalProfileForm({
  token,
  profile,
  canManage,
  headingRef,
  linesRef,
}: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const baseId = useId();
  const [draft, setDraft] = useState<ProfileDraft>(() => profileDraft(profile));
  useFiscalLocalDraft(
    "profile",
    canManage && profilePatch(profile, draft).changed.length > 0,
  );
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [errors, setErrors] = useState<Map<string, FieldIssue>>(new Map());
  const [notice, setNotice] = useState<Notice>(null);
  const [saveState, setSaveState] = useState<ButtonActionState>("idle");
  const [postal, setPostal] = useState<PostalState>({ phase: "idle" });
  const [filled, setFilled] = useState<ProfileTextField[]>([]);
  const lookedUp = useRef<string | null>(
    profile.addressPostalCode ? onlyDigits(profile.addressPostalCode) : null,
  );
  const gesture = useRef<FiscalGesture | null>(null);
  const advanced = useRef<HTMLDetailsElement>(null);

  // Uma gravacao NOVA no servidor (de outra aba ou de outra pessoa) entra no
  // rascunho campo a campo: o que a pessoa mudou aqui fica, o resto vem do
  // servidor, e o rodape diz que os dados mudaram. A releitura do mesmo
  // retrato nao mexe em nada.
  const seen = useRef(profile.updatedAt ?? "none");
  const base = useRef<ProfileDraft>(draft);
  useEffect(() => {
    const stamp = profile.updatedAt ?? "none";
    if (stamp === seen.current) return;
    seen.current = stamp;
    const next = profileDraft(profile);
    const rebased = rebaseProfileDraft(base.current, next, draftRef.current);
    base.current = next;
    setDraft(rebased.draft);
    if (rebased.kept) {
      setNotice({ tone: "info", text: t("fiscal.profile.changedElsewhere") });
    }
  }, [profile, t]);

  useEffect(() => {
    if (filled.length === 0) return;
    const timer = window.setTimeout(() => setFilled([]), HOLD_MS + 400);
    return () => window.clearTimeout(timer);
  }, [filled]);

  useEffect(() => {
    if (saveState !== "success") return;
    const timer = window.setTimeout(() => setSaveState("idle"), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  const lookup = useMutation({
    mutationFn: (postalCode: string) =>
      lookupFiscalPostalCode(token, postalCode),
    onMutate: () => setPostal({ phase: "searching" }),
    onSuccess: (address: FiscalPostalCodeAddress, postalCode) => {
      // Duas buscas que se cruzam: so a do CEP que esta no campo agora
      // preenche o endereco; a resposta velha nao pinta por cima.
      if (onlyDigits(draftRef.current.addressPostalCode) !== postalCode) return;
      const result = applyPostalAddress(draftRef.current, address);
      setDraft(result.draft);
      setFilled(result.filled);
      setPostal({ phase: "found", ibgeMissing: result.ibgeMissing });
    },
    onError: (error, postalCode) => {
      // So o CEP que RESPONDEU fica lembrado: depois de uma falha, apagar e
      // redigitar o mesmo CEP busca de novo (a tela diz "tente de novo").
      if (lookedUp.current === postalCode) lookedUp.current = null;
      if (onlyDigits(draftRef.current.addressPostalCode) !== postalCode) return;
      setPostal({
        phase: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.profile.failed")),
      });
    },
  });

  const companyLookup = useMutation({
    mutationFn: (cnpj: string) => lookupFiscalCompany(token, cnpj),
    onMutate: () => setNotice(null),
    onSuccess: (company, cnpj) => {
      if (onlyDigits(draftRef.current.cnpj) !== cnpj || company.cnpj !== cnpj)
        return;
      const next = { ...draftRef.current };
      const changed: ProfileTextField[] = [];
      const fields = [
        "legalName",
        "tradeName",
        "stateRegistration",
        "addressPostalCode",
        "addressStreet",
        "addressNumber",
        "addressComplement",
        "addressDistrict",
        "cityName",
        "cityIbgeCode",
        "state",
      ] as const;
      for (const field of fields) {
        const value = company[field];
        if (!next[field].trim() && value && !locked(field)) {
          next[field] =
            field === "addressPostalCode" ? formatPostalCode(value) : value;
          changed.push(field);
        }
      }
      setDraft(next);
      setFilled(changed);
      setNotice({ tone: "info", text: t("fiscal.setup.companyFound") });
    },
    onError: (error, cnpj) => {
      if (onlyDigits(draftRef.current.cnpj) !== cnpj) return;
      setNotice({
        tone: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.setup.companyFailed")),
      });
    },
  });

  const save = useMutation({
    mutationFn: (patch: FiscalProfilePatch) =>
      updateFiscalProfile(
        token,
        patch,
        gestureKeyFor(gesture, "profile", patch, fiscalGestureKey),
      ),
    onMutate: () => {
      setSaveState("loading");
      return { submitted: draftRef.current };
    },
    onSuccess: (result, _patch, context) => {
      settleGesture(gesture, null);
      seen.current = result.updatedAt ?? "none";
      queryClient.setQueryData(FISCAL_QUERY_KEYS.profile, result);
      base.current = profileDraft(result);
      const rebased = rebaseProfileDraft(
        context?.submitted ?? draftRef.current,
        base.current,
        draftRef.current,
      );
      setDraft(rebased.draft);
      setErrors(new Map());
      setNotice({
        tone: rebased.kept ? "info" : "ok",
        text: t(
          rebased.kept
            ? "fiscal.profile.savedWithDraft"
            : "fiscal.profile.saved",
        ),
      });
      setSaveState(rebased.kept ? "idle" : "success");
      // O regime decide quais codigos cada produto precisa, e o emitente
      // completo muda o que falta: a prontidao e a tabela releem.
      void queryClient.invalidateQueries({
        queryKey: FISCAL_QUERY_KEYS.readiness,
      });
      void queryClient.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.codes });
    },
    onError: (error) => {
      // Recusa nomeada fecha o gesto; timeout e "ainda gravando" mantem a chave.
      settleGesture(gesture, error);
      const issues = serverFieldErrors(error);
      if (
        [...issues.keys()].some((field) =>
          /^(nfceSeries|sefazEnvironment|serviceFeeMode|deliveryFeeMode|residualLineMode|nonProductLineCodes)/.test(
            field,
          ),
        ) &&
        advanced.current
      ) {
        advanced.current.open = true;
      }
      setErrors(issues);
      setSaveState("idle");
      setNotice({
        tone: "error",
        text:
          issues.size > 0
            ? t("fiscal.profile.invalid")
            : fiscalErrorMessage(error, t, t("fiscal.profile.failed")),
      });
    },
  });

  const enabled = Boolean(profile.issuanceEnabledAt);
  const locked = (field: string) =>
    !canManage ||
    (enabled && (ENABLED_LOCKED_FIELDS as readonly string[]).includes(field));
  const regime = draft.taxRegime === "" ? null : Number(draft.taxRegime);
  const lineFields = visibleFiscalFields(regime);

  function update<K extends keyof ProfileDraft>(
    field: K,
    value: ProfileDraft[K],
  ) {
    setDraft((current) => ({ ...current, [field]: value }));
    setNotice(null);
    if (errors.has(field as string)) {
      setErrors((current) => {
        const next = new Map(current);
        next.delete(field as string);
        return next;
      });
    }
  }

  function changePostalCode(value: string) {
    const masked = formatPostalCode(value);
    update("addressPostalCode", masked);
    const digits = onlyDigits(masked);
    if (digits.length !== 8) {
      if (postal.phase !== "idle") setPostal({ phase: "idle" });
      return;
    }
    if (digits === lookedUp.current || !canManage) return;
    lookedUp.current = digits;
    lookup.mutate(digits);
  }

  function changeLineCode(
    line: keyof ProfileDraft["lineCodes"],
    field: ProductFiscalField,
    value: string,
  ) {
    setDraft((current) => ({
      ...current,
      lineCodes: {
        ...current.lineCodes,
        [line]: { ...current.lineCodes[line], [field]: value },
      },
    }));
    setNotice(null);
    // Corrigir o codigo apaga a marca da recusa dele, como nos outros campos.
    const key = `nonProductLineCodes.${line}.${field}`;
    setErrors((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canManage || save.isPending) return;
    const { patch, changed } = profilePatch(profile, draft);
    if (changed.length === 0) {
      setNotice({ tone: "ok", text: t("fiscal.profile.nothing") });
      return;
    }
    save.mutate(patch);
  }

  const filledIndex = (field: ProfileTextField) => filled.indexOf(field);

  function fieldIssue(field: string) {
    return errors.get(field) ?? null;
  }

  function issueText(issue: FieldIssue) {
    return t(`fiscal.profile.reasons.${issue.reason}`, {
      defaultValue: t("fiscal.profile.reasons.generic"),
    });
  }

  function textField(
    field: ProfileTextField,
    options: {
      wide?: boolean;
      inputMode?: "numeric" | "text";
      autoComplete?: string;
      maxLength?: number;
      format?: (value: string) => string;
      status?: string | null;
    } = {},
  ) {
    const id = `${baseId}-${field}`;
    const issue = fieldIssue(field);
    const order = filledIndex(field);
    const isLocked = locked(field);
    const hint = issue
      ? issueText(issue)
      : options.status
        ? options.status
        : enabled && isLocked && canManage
          ? t("fiscal.profile.locked")
          : HINTED.has(field)
            ? t(`fiscal.profile.hints.${field}`)
            : null;
    return (
      <div
        className={[
          "fsc-field",
          options.wide ? "is-wide" : "",
          order >= 0 ? "is-filled" : "",
          issue ? "is-invalid" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ "--fsc-i": cascadeIndex(order) } as CSSProperties}
      >
        <div className="ssec-field-heading">
          <label className="fsc-field__label" htmlFor={id}>
            {t(`fiscal.profile.labels.${field}`)}
          </label>
          {field === "cnpj" || field === "stateRegistration" ? (
            <TopicHelp topic="fiscal-company" />
          ) : null}
        </div>
        <input
          id={id}
          type="text"
          value={draft[field]}
          readOnly={isLocked}
          inputMode={options.inputMode ?? "text"}
          autoComplete={options.autoComplete ?? "off"}
          maxLength={options.maxLength}
          aria-invalid={issue ? true : undefined}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(event) =>
            field === "addressPostalCode"
              ? changePostalCode(event.target.value)
              : update(
                  field,
                  options.format
                    ? options.format(event.target.value)
                    : event.target.value,
                )
          }
        />
        {hint ? (
          <small id={`${id}-hint`} className="fsc-field__hint">
            {hint}
          </small>
        ) : null}
      </div>
    );
  }

  const postalStatus =
    postal.phase === "searching"
      ? t("fiscal.profile.postal.searching")
      : postal.phase === "found"
        ? t("fiscal.profile.postal.found")
        : postal.phase === "error"
          ? postal.text
          : null;

  const regimeIssue = fieldIssue("taxRegime");
  const seriesIssue = fieldIssue("nfceSeries");
  const productionOpen =
    profile.ceiling.productionAllowed ||
    profile.sefazEnvironment === "PRODUCAO";

  return (
    <section
      className="fsc-card fsc-profile"
      aria-labelledby={`${baseId}-title`}
    >
      <header className="fsc-section-head">
        <span className="fsc-section-icon" aria-hidden="true">
          <Building2 size={18} />
        </span>
        <div>
          <h3 id={`${baseId}-title`} ref={headingRef} tabIndex={-1}>
            {t("fiscal.profile.title")}
          </h3>
          <p>{t("fiscal.profile.intro")}</p>
        </div>
      </header>

      <form className="fsc-form" onSubmit={submit} noValidate>
        <fieldset className="fsc-group">
          <legend>{t("fiscal.profile.groups.company")}</legend>
          <div className="fsc-grid">
            {textField("cnpj", {
              format: formatCnpj,
              maxLength: 18,
              autoComplete: "off",
            })}
            {canManage ? (
              <div className="fsc-field fsc-company-lookup">
                <Button
                  type="button"
                  variant="secondary"
                  state={companyLookup.isPending ? "loading" : "idle"}
                  disabled={
                    onlyDigits(draft.cnpj).length !== 14 ||
                    companyLookup.isPending
                  }
                  onClick={() => companyLookup.mutate(onlyDigits(draft.cnpj))}
                >
                  {t("fiscal.setup.companyLookup")}
                </Button>
                <small className="fsc-field__hint">
                  {t("fiscal.setup.companyLookupHint")}
                </small>
              </div>
            ) : null}
            {textField("stateRegistration", {
              inputMode: "numeric",
              maxLength: 20,
            })}
            <div
              className={`fsc-field is-wide ${regimeIssue ? "is-invalid" : ""}`}
            >
              <div className="ssec-field-heading">
                <label
                  className="fsc-field__label"
                  htmlFor={`${baseId}-taxRegime`}
                >
                  {t("fiscal.profile.labels.taxRegime")}
                </label>
                <TopicHelp topic="fiscal-regime" />
              </div>
              <select
                id={`${baseId}-taxRegime`}
                value={draft.taxRegime}
                disabled={locked("taxRegime")}
                aria-invalid={regimeIssue ? true : undefined}
                aria-describedby={`${baseId}-taxRegime-hint`}
                onChange={(event) => update("taxRegime", event.target.value)}
              >
                <option value="">{t("fiscal.choose")}</option>
                {TAX_REGIMES.map((code) => (
                  <option key={code} value={String(code)}>
                    {t(`fiscal.profile.regimes.${code}`)}
                  </option>
                ))}
              </select>
              <small
                id={`${baseId}-taxRegime-hint`}
                className="fsc-field__hint"
              >
                {regimeIssue
                  ? issueText(regimeIssue)
                  : t("fiscal.profile.hints.taxRegime")}
              </small>
            </div>
            {textField("legalName", {
              wide: true,
              maxLength: 60,
              autoComplete: "organization",
            })}
            {textField("tradeName", { wide: true, maxLength: 60 })}
          </div>
        </fieldset>

        <fieldset className="fsc-group">
          <legend>
            <MapPin size={14} aria-hidden="true" />
            {t("fiscal.profile.groups.address")}
          </legend>
          <div className="fsc-grid">
            {textField("addressPostalCode", {
              inputMode: "numeric",
              maxLength: 9,
              autoComplete: "postal-code",
              status: postalStatus,
            })}
            {textField("addressStreet", { wide: true, maxLength: 60 })}
            {textField("addressNumber", { maxLength: 60 })}
            {textField("addressComplement", { maxLength: 60 })}
            {textField("addressDistrict", { maxLength: 60 })}
            {textField("cityName", { maxLength: 60 })}
            {textField("state", {
              maxLength: 2,
              format: (value) => value.toUpperCase(),
            })}
            {textField("cityIbgeCode", {
              inputMode: "numeric",
              maxLength: 7,
              status:
                postal.phase === "found" && postal.ibgeMissing
                  ? t("fiscal.profile.postal.ibgeMissing")
                  : null,
            })}
          </div>
        </fieldset>

        <details className="fsc-profile-advanced" ref={advanced}>
          <summary>
            <strong>{t("fiscal.setup.advancedTitle")}</strong>
            <span>
              {t("fiscal.setup.advancedSummary", {
                series: draft.nfceSeries,
                environment: t(
                  `fiscal.profile.environments.${draft.sefazEnvironment}`,
                ),
              })}
            </span>
            <small>
              {NON_PRODUCT_LINES.map(
                ({ mode, line }) =>
                  `${t(`fiscal.profile.lines.${line}`)}: ${t(`fiscal.profile.modes.${draft[mode]}`)}`,
              ).join(" · ")}
            </small>
          </summary>
          <fieldset className="fsc-group">
            <legend>{t("fiscal.profile.groups.nfce")}</legend>
            <div className="fsc-grid">
              <div className={`fsc-field ${seriesIssue ? "is-invalid" : ""}`}>
                <label
                  className="fsc-field__label"
                  htmlFor={`${baseId}-series`}
                >
                  {t("fiscal.profile.labels.nfceSeries")}
                </label>
                <input
                  id={`${baseId}-series`}
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={draft.nfceSeries}
                  readOnly={locked("nfceSeries")}
                  aria-invalid={seriesIssue ? true : undefined}
                  aria-describedby={`${baseId}-series-hint`}
                  onChange={(event) =>
                    update("nfceSeries", onlyDigits(event.target.value))
                  }
                />
                <small id={`${baseId}-series-hint`} className="fsc-field__hint">
                  {seriesIssue
                    ? issueText(seriesIssue)
                    : t("fiscal.profile.hints.nfceSeries")}
                </small>
              </div>
              <div
                className="fsc-field is-wide"
                role="radiogroup"
                aria-labelledby={`${baseId}-env`}
              >
                <div className="ssec-field-heading">
                  <span id={`${baseId}-env`} className="fsc-field__label">
                    {t("fiscal.profile.labels.sefazEnvironment")}
                  </span>
                  <TopicHelp topic="fiscal-environment" />
                </div>
                <div className="fsc-segment">
                  {(["HOMOLOGACAO", "PRODUCAO"] as const).map((environment) => {
                    const blocked =
                      locked("sefazEnvironment") ||
                      (environment === "PRODUCAO" && !productionOpen);
                    return (
                      <label
                        key={environment}
                        className={[
                          "fsc-segment__option",
                          draft.sefazEnvironment === environment ? "is-on" : "",
                          blocked ? "is-blocked" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        <input
                          type="radio"
                          name={`${baseId}-environment`}
                          value={environment}
                          checked={draft.sefazEnvironment === environment}
                          disabled={blocked}
                          onChange={() =>
                            update("sefazEnvironment", environment)
                          }
                        />
                        <span>
                          {t(`fiscal.profile.environments.${environment}`)}
                        </span>
                      </label>
                    );
                  })}
                </div>
                {!productionOpen ? (
                  <small className="fsc-field__hint">
                    {t("fiscal.profile.productionClosed")}
                  </small>
                ) : null}
              </div>
            </div>
          </fieldset>

          <fieldset className="fsc-group" ref={linesRef} tabIndex={-1}>
            <legend>{t("fiscal.profile.groups.lines")}</legend>
            <p className="fsc-muted">{t("fiscal.profile.linesIntro")}</p>
            <div className="fsc-lines-modes">
              {NON_PRODUCT_LINES.map(({ mode, line }) => {
                // A recusa da taxa inteira (sem campo) fica no seletor dela;
                // a de cada codigo, no campo do codigo.
                const issue =
                  fieldIssue(mode) ?? fieldIssue(`nonProductLineCodes.${line}`);
                const lineIssues = new Map<string, FieldIssue>();
                const prefix = `nonProductLineCodes.${line}.`;
                for (const [key, value] of errors) {
                  if (key.startsWith(prefix)) {
                    lineIssues.set(key.slice(prefix.length), {
                      reason: value.codeReason ?? value.reason,
                    });
                  }
                }
                return (
                  <div key={line} className="fsc-line-mode">
                    <div className={`fsc-field ${issue ? "is-invalid" : ""}`}>
                      <label
                        className="fsc-field__label"
                        htmlFor={`${baseId}-${mode}`}
                      >
                        {t(`fiscal.profile.lines.${line}`)}
                      </label>
                      <select
                        id={`${baseId}-${mode}`}
                        value={draft[mode]}
                        disabled={!canManage}
                        aria-invalid={issue ? true : undefined}
                        aria-describedby={
                          issue ? `${baseId}-${mode}-hint` : undefined
                        }
                        onChange={(event) =>
                          update(
                            mode,
                            event.target.value as ProfileDraft[typeof mode],
                          )
                        }
                      >
                        {NON_PRODUCT_LINE_MODES.map((option) => (
                          <option key={option} value={option}>
                            {t(`fiscal.profile.modes.${option}`)}
                          </option>
                        ))}
                      </select>
                      {issue ? (
                        <small
                          id={`${baseId}-${mode}-hint`}
                          className="fsc-field__hint"
                        >
                          {issueText(issue)}
                        </small>
                      ) : null}
                    </div>
                    {draft[mode] === "ITEM" ? (
                      <div
                        className="fsc-line-codes"
                        role="group"
                        aria-label={t("fiscal.profile.lineCodes", {
                          line: t(`fiscal.profile.lines.${line}`),
                        })}
                      >
                        <FiscalCodeFields
                          idPrefix={`${baseId}-${line}`}
                          fields={lineFields}
                          draft={draft.lineCodes[line]}
                          errors={lineIssues}
                          disabled={!canManage}
                          onChange={(field, value) =>
                            changeLineCode(line, field, value)
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </fieldset>
        </details>
        {canManage ? (
          <footer className="fsc-form__foot">
            <Button
              type="submit"
              variant="primary"
              className="fsc-cta"
              state={saveState}
            >
              {t("fiscal.profile.save")}
            </Button>
            {notice ? (
              <p
                className={`fsc-notice is-${notice.tone}`}
                role={notice.tone === "error" ? "alert" : "status"}
              >
                {notice.text}
              </p>
            ) : null}
          </footer>
        ) : (
          <p className="fsc-muted">{t("fiscal.panel.readOnly")}</p>
        )}
      </form>
    </section>
  );
}
