import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  LockKeyhole,
  ShieldCheck,
  Store,
  X,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  isCommissionBpsValid,
  isIntegrationConfigReady,
  parseCommissionPercent,
} from "../../lib/integration-ui";
import type { SetupWizardProps } from "./IntegrationSetupCenter";

/** Configuration uses the existing sealed-secret API; this wizard never activates orders. */
export function IfoodConnectionWizard({
  brands = [],
  brandLocked = false,
  draft,
  step,
  pending,
  editing,
  storedSecret,
  managed = false,
  platformConfigured = false,
  onManagedMode,
  onDraft,
  onStep,
  onClose,
  onCreate,
}: SetupWizardProps) {
  const mainStore = useBrandLens().brands.find(
    (brand) => brand.id === MAIN_STORE_ID,
  );
  const { t } = useTranslation();
  const title = useRef<HTMLHeadingElement>(null);
  const k = "integrations.center.";
  // Platform availability cannot attest credentials on an existing draft.
  const managedHasAccess = editing ? storedSecret : platformConfigured;
  const ready =
    Boolean(draft.displayName.trim()) &&
    (managed
      ? /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          draft.merchantId.trim(),
        )
      : isIntegrationConfigReady(
          storedSecret && !draft.secret
            ? { ...draft, secret: "stored" }
            : draft,
        ));
  const validCommission = isCommissionBpsValid(
    parseCommissionPercent(draft.commissionPercent),
  );
  useEffect(() => {
    title.current?.focus();
  }, [step]);

  return (
    <section
      className="ifood-wizard"
      aria-labelledby="ifood-wizard-title"
      aria-busy={pending}
    >
      <header>
        <div>
          <span className="ifood-eyebrow">
            {t(k + "setup.step", { step: step - 1 })}
          </span>
          <h2 id="ifood-wizard-title" tabIndex={-1} ref={title}>
            {t(
              k +
                (step === 3
                  ? "onboarding.reviewTitle"
                  : editing
                    ? "setup.edit"
                    : "onboarding.formTitle"),
            )}
          </h2>
          <p>
            {t(
              k +
                (step === 3 ? "onboarding.reviewHint" : "onboarding.formHint"),
            )}
          </p>
        </div>
        <button
          type="button"
          className="cust-ghost ifood-icon-button"
          onClick={onClose}
          disabled={pending}
          aria-label={t(k + "wizard.closeAria")}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <ol
        className="ifood-form-progress"
        aria-label={t(k + "onboarding.formProgress")}
      >
        {[2, 3].map((value) => (
          <li
            key={value}
            aria-current={step === value ? "step" : undefined}
            className={step >= value ? "is-current" : ""}
          >
            <span>
              {step > value ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                value - 1
              )}
            </span>
            {t(
              k +
                (value === 2
                  ? "onboarding.detailsStep"
                  : "onboarding.reviewStep"),
            )}
          </li>
        ))}
      </ol>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending && ready) {
            if (step === 2) onStep(3);
            else onCreate();
          }
        }}
      >
        {step === 2 ? (
          <div className="ifood-form-body">
            <fieldset disabled={pending}>
              <legend>
                <Store size={18} aria-hidden="true" />
                {t(k + "onboarding.storeSection")}
              </legend>
              <div className="ifood-field-grid">
                <label>
                  {t(k + "wizard.connectionName")}
                  <input
                    autoComplete="organization"
                    value={draft.displayName}
                    maxLength={120}
                    onChange={(event) =>
                      onDraft({ ...draft, displayName: event.target.value })
                    }
                  />
                </label>
                {brands.length > 0 ? (
                  <label>
                    {t(k + "wizard.brand")}
                    <select
                      value={draft.brandId ?? ""}
                      disabled={brandLocked}
                      onChange={(event) =>
                        onDraft({ ...draft, brandId: event.target.value })
                      }
                    >
                      <option value="">
                        {mainStore
                          ? t("shell.brand.ifoodMainOption", { name: mainStore.name })
                          : t(k + "wizard.brandNone")}
                      </option>
                      {brands.map((brand) => (
                        <option key={brand.id} value={brand.id}>
                          {brand.name}
                        </option>
                      ))}
                    </select>
                    {brandLocked ? (
                      <small>{t("shell.brand.ifoodBrandLocked")}</small>
                    ) : null}
                  </label>
                ) : null}
                <label>
                  {t(k + "wizard.ifoodMerchantId")}
                  <input
                    autoCapitalize="none"
                    spellCheck={false}
                    autoComplete="off"
                    value={draft.merchantId}
                    maxLength={191}
                    placeholder="00000000-0000-0000-0000-000000000000"
                    onChange={(event) =>
                      onDraft({ ...draft, merchantId: event.target.value })
                    }
                  />
                  <small>{t(k + "onboarding.merchantHint")}</small>
                </label>
              </div>
              <details className="ifood-inline-help">
                <summary>{t(k + "onboarding.findId")}</summary>
                <p>{t(k + "onboarding.findIdHelp")}</p>
                <a
                  href="https://portal.ifood.com.br/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t(k + "onboarding.openPartner")}{" "}
                  <ArrowRight size={14} aria-hidden="true" />
                </a>
              </details>
            </fieldset>
            {managed ? (
              <div className="ifood-safe-note">
                <ShieldCheck size={20} aria-hidden="true" />
                <div>
                  <strong>{t(k + "onboarding.managedTitle")}</strong>
                  <p>
                    {t(
                      k +
                        (managedHasAccess
                          ? "onboarding.managedReady"
                          : "onboarding.managedPending"),
                    )}
                  </p>
                </div>
              </div>
            ) : (
              <fieldset disabled={pending}>
                <legend>
                  <LockKeyhole size={18} aria-hidden="true" />
                  {t(k + "onboarding.appSection")}
                </legend>
                <p className="ifood-section-hint">
                  {t(k + "onboarding.appHint")}
                </p>
                <div className="ifood-field-grid">
                  <label>
                    {t(k + "wizard.ifoodClientId")}
                    <input
                      autoCapitalize="none"
                      spellCheck={false}
                      autoComplete="off"
                      value={draft.clientId}
                      maxLength={191}
                      onChange={(event) =>
                        onDraft({ ...draft, clientId: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    {t(k + "wizard.ifoodSecret")}
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={draft.secret}
                      maxLength={65_536}
                      onChange={(event) =>
                        onDraft({ ...draft, secret: event.target.value })
                      }
                    />
                    <small>
                      {t(
                        k +
                          (storedSecret
                            ? "setup.keepSecret"
                            : "onboarding.secretHint"),
                      )}
                    </small>
                  </label>
                </div>
              </fieldset>
            )}
            {!editing && onManagedMode && (
              <button
                type="button"
                className="cust-ghost ifood-mode-switch"
                disabled={pending}
                onClick={() => onManagedMode(!managed)}
              >
                {t(
                  k + (managed ? "onboarding.ownApp" : "onboarding.useMawall"),
                )}
              </button>
            )}
            {!managed && (
              <details
                className="ifood-optional"
                open={!validCommission || undefined}
              >
                <summary>
                  {t(k + "onboarding.optionalTitle")}
                  <span>{t(k + "onboarding.optionalTag")}</span>
                </summary>
                <fieldset disabled={pending} className="ifood-field-grid">
                  <label>
                    {t(k + "wizard.externalRef")}
                    <input
                      value={draft.externalAccountRef}
                      maxLength={191}
                      onChange={(event) =>
                        onDraft({
                          ...draft,
                          externalAccountRef: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label>
                    {t(k + "wizard.ifoodCommission")}
                    <input
                      inputMode="decimal"
                      value={draft.commissionPercent}
                      maxLength={6}
                      placeholder="12,5"
                      aria-invalid={!validCommission || undefined}
                      onChange={(event) =>
                        onDraft({
                          ...draft,
                          commissionPercent: event.target.value,
                        })
                      }
                    />
                    <small role={!validCommission ? "alert" : undefined}>
                      {t(
                        k +
                          (validCommission
                            ? "wizard.ifoodCommissionHint"
                            : "wizard.ifoodCommissionInvalid"),
                      )}
                    </small>
                  </label>
                </fieldset>
              </details>
            )}
          </div>
        ) : (
          <div className="ifood-review">
            <div className="ifood-review-identity">
              <span className="ifood-store-icon">
                <Store size={25} aria-hidden="true" />
              </span>
              <div>
                <span className="ifood-eyebrow">
                  {t(k + "onboarding.storeSection")}
                </span>
                <h3>{draft.displayName}</h3>
              </div>
            </div>
            <dl>
              <div>
                <dt>{t(k + "wizard.ifoodMerchantId")}</dt>
                <dd>{draft.merchantId.trim()}</dd>
              </div>
              {!managed && (
                <div>
                  <dt>{t(k + "wizard.ifoodClientId")}</dt>
                  <dd>{draft.clientId.trim()}</dd>
                </div>
              )}
              <div>
                <dt>{t(k + "setup.credentials")}</dt>
                <dd>
                  <LockKeyhole size={15} aria-hidden="true" />
                  {t(
                    k +
                      (managed
                        ? managedHasAccess
                          ? "onboarding.managedReadyLabel"
                          : "onboarding.managedPendingLabel"
                        : storedSecret && !draft.secret
                          ? "setup.credentialsSaved"
                          : "wizard.review.sealed"),
                  )}
                </dd>
              </div>
              {!managed && draft.commissionPercent.trim() && (
                <div>
                  <dt>{t(k + "wizard.ifoodCommission")}</dt>
                  <dd>{draft.commissionPercent.trim()}%</dd>
                </div>
              )}
            </dl>
            <p className="ifood-safe-note">
              <ShieldCheck size={20} aria-hidden="true" />
              {t(k + "onboarding.afterSave")}
            </p>
          </div>
        )}
        <footer>
          {step === 3 ? (
            <button
              type="button"
              className="cust-ghost"
              onClick={() => onStep(2)}
              disabled={pending}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              {t(k + "wizard.back")}
            </button>
          ) : (
            <span className="ifood-safe-caption">
              <LockKeyhole size={15} aria-hidden="true" />
              {t(k + "onboarding.protected")}
            </span>
          )}
          <button
            type="submit"
            className="cust-primary"
            disabled={pending || !ready}
          >
            {t(
              k +
                (pending
                  ? "wizard.creating"
                  : step === 2
                    ? "wizard.continue"
                    : editing
                      ? "setup.save"
                      : "wizard.create"),
            )}
            <ArrowRight size={17} aria-hidden="true" />
          </button>
        </footer>
      </form>
    </section>
  );
}
