import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Power } from "lucide-react";
import { useId, useState, type FormEvent, type Ref } from "react";
import { useTranslation } from "react-i18next";
import {
  fiscalGestureKey,
  registerFiscalCompany,
  disableFiscalIssuance,
  enableFiscalIssuance,
  type FiscalReadiness,
  type RegisterFiscalCompanyResult,
} from "../../../lib/fiscal-api";
import { formatDateTime } from "../../../ui/formatters";
import { Button, type ButtonActionState } from "../../../ui/components/Button";
import { FISCAL_QUERY_KEYS, fiscalErrorMessage } from "./fiscal-view";

type Props = {
  token: string;
  readiness: FiscalReadiness;
  /** `settings.manage`: cadastra na Focus e liga/desliga. */
  canManage: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
};

type Notice = { tone: "ok" | "error" | "info"; text: string } | null;

/** O .pfx lido pelo navegador, em base64, sem o prefixo `data:`. */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/*
 * LIGAR A NOTA FISCAL (passo F6), em dois gestos:
 *
 *  1. o certificado A1 (.pfx), a senha e o CSC vao direto para a Focus NFe;
 *     "Validar" pergunta a Focus sem cadastrar (dryRun); "Cadastrar" cria a
 *     empresa (ou atualiza a mesma, quando ja existe). O MaWall guarda so o
 *     id da empresa e a validade do certificado;
 *  2. com a prontidao sem pendencia, "Ligar nota fiscal": a venda a partir de
 *     agora sai com nota. "Desligar" para as proximas; a que ja saiu termina.
 *
 * O token de emissao da empresa e do servidor (equipe do MaWall): a tela so
 * mostra se a variavel ja esta la, pelo nome. Senha e certificado ficam so
 * na memoria deste componente e somem ao sair da aba.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
export function FiscalActivationCard({
  token,
  readiness,
  canManage,
  headingRef,
}: Props) {
  const { t } = useTranslation();
  const baseId = useId();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [cscId, setCscId] = useState("");
  const [cscCode, setCscCode] = useState("");
  const [withProduction, setWithProduction] = useState(false);
  const [cscProdId, setCscProdId] = useState("");
  const [cscProdCode, setCscProdCode] = useState("");
  const [result, setResult] = useState<RegisterFiscalCompanyResult | null>(
    null,
  );
  const [notice, setNotice] = useState<Notice>(null);
  const [registerState, setRegisterState] =
    useState<ButtonActionState>("idle");
  const [toggleState, setToggleState] = useState<ButtonActionState>("idle");

  const { state, profile } = readiness;
  const hasCompany = !readiness.blockers.some(
    (blocker) => blocker.code === "PROVIDER_COMPANY_MISSING",
  );

  const register = useMutation({
    mutationFn: async (dryRun: boolean) => {
      if (!file) throw new Error("no file");
      const certificateBase64 = await readAsBase64(file);
      return registerFiscalCompany(token, {
        certificateBase64,
        certificatePassword: password,
        cscHomologation: cscId || cscCode ? { id: cscId, code: cscCode } : null,
        cscProduction:
          withProduction && (cscProdId || cscProdCode)
            ? { id: cscProdId, code: cscProdCode }
            : null,
        dryRun,
      });
    },
    onMutate: () => {
      setNotice(null);
      setRegisterState("loading");
    },
    onSuccess: (data) => {
      setResult(data);
      setRegisterState("success");
      setNotice({
        tone: data.certificateCnpjMismatch ? "error" : "ok",
        text: data.certificateCnpjMismatch
          ? t("fiscal.activation.cnpjMismatch")
          : data.dryRun
            ? t("fiscal.activation.validated")
            : t("fiscal.activation.registered", { ref: data.companyRef }),
      });
      if (!data.dryRun) {
        // A senha nao fica na tela depois que a Focus aceitou.
        setPassword("");
        void queryClient.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.root });
      }
    },
    onError: (error) => {
      setRegisterState("idle");
      setNotice({
        tone: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.activation.failed")),
      });
    },
  });

  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      enabled
        ? enableFiscalIssuance(token, fiscalGestureKey("enable"))
        : disableFiscalIssuance(token, fiscalGestureKey("disable")),
    onMutate: () => {
      setNotice(null);
      setToggleState("loading");
    },
    onSuccess: (data) => {
      setToggleState("success");
      queryClient.setQueryData(FISCAL_QUERY_KEYS.readiness, data);
      void queryClient.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.root });
      setNotice({
        tone: "ok",
        text:
          data.state === "ENABLED"
            ? t("fiscal.activation.enabled")
            : t("fiscal.activation.disabled"),
      });
    },
    onError: (error) => {
      setToggleState("idle");
      setNotice({
        tone: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.activation.failed")),
      });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>, dryRun: boolean) {
    event.preventDefault();
    if (register.isPending) return;
    register.mutate(dryRun);
  }

  const ready = Boolean(file) && password.length > 0;
  const tokenVariables = result?.tokenVariables ?? [];

  return (
    <section
      className="fsc-card fsc-activation"
      aria-labelledby={`${baseId}-title`}
      data-fiscal-activation={state}
    >
      <header className="fsc-section-head">
        <span className="fsc-section-icon" aria-hidden="true">
          <KeyRound size={18} />
        </span>
        <div>
          <h3 id={`${baseId}-title`} ref={headingRef} tabIndex={-1}>
            {t("fiscal.activation.title")}
          </h3>
          <p>{t("fiscal.activation.intro")}</p>
        </div>
      </header>

      {canManage ? (
        <form
          className="fsc-form"
          noValidate
          onSubmit={(event) => submit(event, false)}
        >
          <fieldset className="fsc-group">
            <div className="fsc-grid">
              <div className="fsc-field is-wide">
                <label
                  className="fsc-field__label"
                  htmlFor={`${baseId}-certificate`}
                >
                  {t("fiscal.activation.certificate")}
                </label>
                <input
                  id={`${baseId}-certificate`}
                  type="file"
                  accept=".pfx,.p12,application/x-pkcs12"
                  aria-describedby={`${baseId}-certificate-hint`}
                  onChange={(event) =>
                    setFile(event.target.files?.[0] ?? null)
                  }
                />
                <small
                  id={`${baseId}-certificate-hint`}
                  className="fsc-field__hint"
                >
                  {file
                    ? t("fiscal.activation.certificateChosen", {
                        name: file.name,
                      })
                    : t("fiscal.activation.certificateHint")}
                </small>
              </div>
              <div className="fsc-field">
                <label
                  className="fsc-field__label"
                  htmlFor={`${baseId}-password`}
                >
                  {t("fiscal.activation.password")}
                </label>
                <input
                  id={`${baseId}-password`}
                  type="password"
                  autoComplete="off"
                  value={password}
                  maxLength={128}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <div className="fsc-field">
                <label className="fsc-field__label" htmlFor={`${baseId}-cscid`}>
                  {t("fiscal.activation.cscId")}
                </label>
                <input
                  id={`${baseId}-cscid`}
                  inputMode="numeric"
                  autoComplete="off"
                  value={cscId}
                  maxLength={6}
                  onChange={(event) =>
                    setCscId(event.target.value.replace(/\D/g, ""))
                  }
                />
              </div>
              <div className="fsc-field is-wide">
                <label
                  className="fsc-field__label"
                  htmlFor={`${baseId}-csccode`}
                >
                  {t("fiscal.activation.cscCode")}
                </label>
                <input
                  id={`${baseId}-csccode`}
                  autoComplete="off"
                  value={cscCode}
                  maxLength={36}
                  aria-describedby={`${baseId}-csc-hint`}
                  onChange={(event) => setCscCode(event.target.value.trim())}
                />
                <small id={`${baseId}-csc-hint`} className="fsc-field__hint">
                  {t("fiscal.activation.cscHint")}
                </small>
              </div>
              <label className="fsc-field is-wide fsc-check">
                <input
                  type="checkbox"
                  checked={withProduction}
                  onChange={(event) => setWithProduction(event.target.checked)}
                />
                {t("fiscal.activation.productionToggle")}
              </label>
              {withProduction ? (
                <>
                  <div className="fsc-field">
                    <label
                      className="fsc-field__label"
                      htmlFor={`${baseId}-cscprodid`}
                    >
                      {t("fiscal.activation.cscProductionId")}
                    </label>
                    <input
                      id={`${baseId}-cscprodid`}
                      inputMode="numeric"
                      autoComplete="off"
                      value={cscProdId}
                      maxLength={6}
                      onChange={(event) =>
                        setCscProdId(event.target.value.replace(/\D/g, ""))
                      }
                    />
                  </div>
                  <div className="fsc-field is-wide">
                    <label
                      className="fsc-field__label"
                      htmlFor={`${baseId}-cscprodcode`}
                    >
                      {t("fiscal.activation.cscProductionCode")}
                    </label>
                    <input
                      id={`${baseId}-cscprodcode`}
                      autoComplete="off"
                      value={cscProdCode}
                      maxLength={36}
                      onChange={(event) =>
                        setCscProdCode(event.target.value.trim())
                      }
                    />
                  </div>
                </>
              ) : null}
            </div>
          </fieldset>

          <footer className="fsc-form__foot">
            <Button
              type="button"
              variant="secondary"
              disabled={!ready || register.isPending}
              onClick={() => register.mutate(true)}
            >
              {t("fiscal.activation.validate")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="fsc-cta"
              disabled={!ready}
              state={registerState}
            >
              {hasCompany
                ? t("fiscal.activation.update")
                : t("fiscal.activation.register")}
            </Button>
          </footer>
        </form>
      ) : (
        <p className="fsc-muted">{t("fiscal.activation.readOnly")}</p>
      )}

      {result ? (
        <div className="fsc-activation__result" role="status">
          {result.companyRef ? (
            <p>{t("fiscal.activation.companyRef", { ref: result.companyRef })}</p>
          ) : null}
          {result.certificateValidUntil ? (
            <p>
              {t("fiscal.activation.validUntil", {
                date: formatDateTime(result.certificateValidUntil),
              })}
            </p>
          ) : null}
          {tokenVariables.length > 0 ? (
            <>
              <h4>{t("fiscal.activation.tokenTitle")}</h4>
              <ul className="fsc-activation__tokens">
                {tokenVariables.map((variable) => {
                  const environment = t(
                    `fiscal.state.environment.${variable.environment}`,
                  );
                  return (
                    <li
                      key={variable.name}
                      className={variable.configured ? "is-ok" : "is-warn"}
                    >
                      {variable.configured
                        ? t("fiscal.activation.tokenReady", { environment })
                        : t("fiscal.activation.tokenMissing", {
                            environment,
                            name: variable.name,
                          })}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="fsc-activation__switch">
        {state === "ENABLED" ? (
          <>
            {profile.issuanceEnabledAt ? (
              <p className="fsc-muted">
                {t("fiscal.activation.enabledSince", {
                  date: formatDateTime(profile.issuanceEnabledAt),
                })}
              </p>
            ) : null}
            {canManage ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  state={toggleState}
                  onClick={() => toggle.mutate(false)}
                >
                  <Power size={16} aria-hidden="true" />
                  {t("fiscal.activation.disable")}
                </Button>
                <small className="fsc-field__hint">
                  {t("fiscal.activation.disableHint")}
                </small>
              </>
            ) : null}
          </>
        ) : canManage ? (
          <>
            <Button
              type="button"
              variant="primary"
              className="fsc-cta"
              disabled={state !== "READY_TO_ENABLE"}
              state={toggleState}
              onClick={() => toggle.mutate(true)}
            >
              <Power size={16} aria-hidden="true" />
              {t("fiscal.activation.enable")}
            </Button>
            {state !== "READY_TO_ENABLE" ? (
              <small className="fsc-field__hint">
                {t("fiscal.activation.notReady")}
              </small>
            ) : null}
          </>
        ) : null}
      </div>

      {notice ? (
        <p
          className={`fsc-notice is-${notice.tone}`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.text}
        </p>
      ) : null}
    </section>
  );
}
