import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../lib/api-error";
import { operatorErrorMessage } from "../../lib/operator-error";
import { Button } from "../../ui/components";
import type { PlatformCommandController } from "./use-platform-command-attempt";

export function PlatformCommandFeedback({ commands, tenantId, surfaceKey, onRead }: {
  commands: PlatformCommandController; tenantId: string; surfaceKey: string; onRead: () => void;
}) {
  const { t } = useTranslation();
  const state = commands.getTenantState(tenantId);
  const own = state.attempts.filter((entry) => entry.surfaceKey === surfaceKey && entry.phase !== "review");
  const attempt = state.conflict ?? own.at(-1);
  const retryAt = attempt?.retryAt ?? 0;
  const [, setClock] = useState(0);
  useEffect(() => {
    if (retryAt <= Date.now()) return;
    const timer = window.setInterval(() => {
      setClock(Date.now());
      if (Date.now() >= retryAt) window.clearInterval(timer);
    }, Math.min(1_000, retryAt - Date.now()));
    return () => window.clearInterval(timer);
  }, [retryAt]);
  if (!attempt) return null;
  const uncertain = ["uncertain", "pending", "blocked"].includes(attempt.phase);
  const failure = attempt.failure;
  const seconds = Math.max(0, Math.ceil((attempt.retryAt - Date.now()) / 1_000));
  return <aside className={`pt-command-feedback is-${attempt.phase}`} aria-label={t("platformPage.commands.attempt")}>
    <p role="status">{t(`platformPage.commands.${attempt.phase}`)}</p>
    {state.conflict?.surfaceKey !== surfaceKey && state.conflict && <p>{t("platformPage.commands.conflict")}</p>}
    <small>{t("platformPage.commands.attempt")}: {attempt.id}</small>
    {failure && <p>{operatorErrorMessage(new ApiError("", failure.status, { code: failure.code }, undefined,
      failure.code ?? undefined, failure.retryAfterSeconds, null, failure.requestId), t, t("platformPage.commands.uncertain"))}</p>}
    {failure?.requestId && <small>{failure.requestId}</small>}
    {attempt.refreshFailed && <p>{t("platformPage.commands.confirmedRefreshFailed")}</p>}
    {uncertain && <>
      <p>{t("platformPage.commands.readNotReceipt")}</p>
      <Button variant="secondary" onClick={onRead}>{t("platformPage.commands.readCurrent")}</Button>
      {attempt.retryAllowed && attempt.surfaceKey === surfaceKey && <>
        <p>{t("platformPage.commands.retryWarning")}</p>
        {seconds > 0 && <p>{t("platformPage.commands.retryAfter", { seconds })}</p>}
        <Button variant="secondary" disabled={seconds > 0 || attempt.phase === "submitting"} onClick={() => void commands.retryExact(attempt.id)}>
          {t("platformPage.commands.retryExact")}
        </Button>
      </>}
    </>}
  </aside>;
}
