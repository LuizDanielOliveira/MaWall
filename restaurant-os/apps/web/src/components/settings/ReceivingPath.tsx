import { useTranslation } from "react-i18next";

/** Orientation only: selection is not a completed setup or a payment status. */
export function ReceivingPath({
  current,
}: {
  current: "account" | "terminal" | "reconciliation";
}) {
  const { t } = useTranslation();
  return (
    <ol
      className="pws-receiving-path"
      aria-label={t("settings.personalWorkspace.receiving.path")}
    >
      {(["account", "terminal", "reconciliation"] as const).map(
        (step, index) => (
          <li key={step} aria-current={step === current ? "step" : undefined}>
            <span aria-hidden="true">{index + 1}</span>
            <strong>{t(`settings.personalWorkspace.receiving.${step}`)}</strong>
          </li>
        ),
      )}
    </ol>
  );
}
