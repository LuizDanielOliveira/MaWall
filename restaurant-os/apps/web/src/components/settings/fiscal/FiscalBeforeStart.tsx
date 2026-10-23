import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen } from "lucide-react";
import "./fiscal-onboarding.css";

/** A static preparation guide: copying this request sends no customer data. */
export function FiscalBeforeStart() {
  const { t } = useTranslation();
  const id = useId();
  const manualText = useRef<HTMLTextAreaElement>(null);
  const [copyState, setCopyState] = useState<
    "idle" | "copying" | "copied" | "manual"
  >("idle");
  const request = t("fiscal.setup.beforeStart.request");

  useEffect(() => {
    if (copyState !== "manual") return;
    manualText.current?.focus();
    manualText.current?.select();
  }, [copyState]);

  async function copyRequest() {
    setCopyState("copying");
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("CLIPBOARD_UNAVAILABLE");
      await navigator.clipboard.writeText(request);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  return (
    <section
      className="fsc-card fsc-before-start"
      aria-labelledby={`${id}-title`}
    >
      <h3 id={`${id}-title`}>
        <BookOpen size={18} aria-hidden="true" />
        {t("fiscal.setup.beforeStart.title")}
      </h3>
      <details className="fsc-csc-help">
        <summary>{t("fiscal.setup.beforeStart.open")}</summary>
        <p>{t("fiscal.setup.beforeStart.intro")}</p>
        <dl>
          {["company", "certificate", "csc", "rules"].map((item) => (
            <div key={item}>
              <dt>{t(`fiscal.setup.beforeStart.${item}.title`)}</dt>
              <dd>{t(`fiscal.setup.beforeStart.${item}.body`)}</dd>
            </div>
          ))}
        </dl>
        <a
          href="https://portal.fazenda.sp.gov.br/servicos/nfce/"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("fiscal.setup.cscLink")}
        </a>
        <h4>{t("fiscal.setup.beforeStart.rehearsalTitle")}</h4>
        <p>{t("fiscal.setup.testHint")}</p>
        <p>{t("fiscal.setup.beforeStart.rehearsal")}</p>
        <p className="fsc-muted">
          {t("fiscal.setup.beforeStart.responsibilities")}
        </p>
        <div className="fsc-before-start__copy">
          <button
            type="button"
            className="fsc-btn"
            disabled={copyState === "copying"}
            onClick={() => void copyRequest()}
          >
            {t("fiscal.setup.beforeStart.copy")}
          </button>
          <small className="fsc-muted">
            {t("fiscal.setup.beforeStart.copyHint")}
          </small>
        </div>
        {copyState === "copied" ? (
          <p role="status">{t("fiscal.setup.beforeStart.copied")}</p>
        ) : null}
        {copyState === "manual" ? (
          <div className="fsc-field">
            <p role="status" id={`${id}-manual-hint`}>
              {t("fiscal.setup.beforeStart.manualHint")}
            </p>
            <label htmlFor={`${id}-request`}>
              {t("fiscal.setup.beforeStart.manualLabel")}
            </label>
            <textarea
              ref={manualText}
              id={`${id}-request`}
              readOnly
              rows={9}
              value={request}
              aria-describedby={`${id}-manual-hint`}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
        ) : null}
      </details>
    </section>
  );
}
