import { useTranslation } from "react-i18next";
import "./onboarding-return.css";

export function OnboardingReturn({ disabled, dirty, onReturn, onDismiss }: {
  disabled: boolean; dirty: boolean; onReturn: () => void; onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return <aside className="onboarding-return" aria-label={t("onboarding.navigation.returnTitle")}>
    <div><strong>{t("onboarding.navigation.returnTitle")}</strong>
      <p>{t(dirty ? "onboarding.navigation.unsaved" : disabled ? "onboarding.navigation.unavailable" : "onboarding.navigation.returnHint")}</p></div>
    <button type="button" disabled={disabled || dirty} onClick={onReturn}>{t("onboarding.navigation.returnAction")}</button>
    <button type="button" onClick={onDismiss}>{t("onboarding.navigation.dismiss")}</button>
  </aside>;
}
