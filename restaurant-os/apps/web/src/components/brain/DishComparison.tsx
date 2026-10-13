import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type ChatActionCard, type ChatDishComparison } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import { operatorErrorMessage } from "../../lib/operator-error";
import { formatCurrency, formatDateTime } from "../../ui/formatters";
import { Button } from "../../ui/components";
import { usePermissions } from "../../auth/permissions";
import "./dish-comparison.css";

export function DishComparison({ comparison, token, onPrepared }: {
  comparison: ChatDishComparison;
  token: string;
  onPrepared: (card: ChatActionCard) => void;
}) {
  const { t } = useTranslation();
  const { canAll } = usePermissions();
  const canPrepare = canAll(["report.view", "product.view", "inventory.view", "product.manage", "inventory.manage"]);
  const [now, setNow] = useState(Date.now);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [pending, setPending] = useState<number | null>(null);
  const [prepared, setPrepared] = useState<number | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const keys = useRef(new Map<number, string>());
  const expires = Date.parse(comparison.expiresAt);
  const expired = !Number.isFinite(expires) || now >= expires;
  const blocked = !canPrepare || expired || invalid || !online || pending !== null || prepared !== null;
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const update = () => { setOnline(navigator.onLine); setNow(Date.now()); };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      document.removeEventListener("visibilitychange", update);
      request.current?.abort();
    };
  }, []);
  async function prepare(indice: number) {
    const variant = comparison.variantes.find(v => v.indice === indice);
    if (blocked || request.current || !navigator.onLine || Date.now() >= expires || !variant || variant.status !== "pronta") return;
    const controller = new AbortController();
    request.current = controller;
    const key = keys.current.get(indice) ?? crypto.randomUUID();
    keys.current.set(indice, key);
    setPending(indice);
    setError(null);
    try {
      const draft = await api.request<ChatActionCard>("/assistant/chat/dish-comparisons/select", {
        method: "POST", token, body: { snapshotToken: comparison.snapshotToken, indice },
        idempotencyKey: key, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (draft.status !== "PROPOSED" || draft.actionKey !== "menu.create_dish" || draft.id.startsWith("preview:")) {
        setInvalid(true);
        setError(t("brain.dishComparison.invalidResponse"));
        return;
      }
      setPrepared(indice);
      onPrepared(draft);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError && [401, 403, 409, 410].includes(failure.status)) {
        setInvalid(true);
        setError(t("brain.dishComparison.changed"));
      } else setError(operatorErrorMessage(failure, t, t("brain.dishComparison.failed")));
    } finally {
      if (!controller.signal.aborted) setPending(null);
      request.current = null;
    }
  }
  const money = (value: number | null) => value === null || !Number.isSafeInteger(value) ? t("brain.dishComparison.unknown") : formatCurrency(value, comparison.currency);
  return (
    <div className="bchat-dish-comparison">
      <p className="bchat-dish-comparison__basis">{t("brain.dishComparison.basis", { at: formatDateTime(comparison.observedAt), until: formatDateTime(comparison.expiresAt) })}</p>
      <p>{t("brain.dishComparison.partial")}</p>
      <div className="bchat-dish-comparison__options">
        {comparison.variantes.map(variant => (
          <section className="bchat-dish-comparison__option" key={variant.indice} aria-label={variant.nome}>
            <h3>{variant.nome}</h3>
            <dl>
              <div><dt>{t("brain.dishComparison.price")}</dt><dd>{money(variant.precoCents)}</dd></div>
              <div><dt>{t("brain.dishComparison.cost")}</dt><dd>{money(variant.custoInsumosCents)}</dd></div>
              <div><dt>{t("brain.dishComparison.contribution")}</dt><dd>{money(variant.contribuicaoParcialCents)}</dd></div>
              <div><dt>{t("brain.dishComparison.cmv")}</dt><dd>{variant.cmvPercent === null ? t("brain.dishComparison.unknown") : `${variant.cmvPercent}%`}</dd></div>
              <div><dt>{t("brain.dishComparison.portions")}</dt><dd>{variant.porcoes ?? t("brain.dishComparison.unknown")}</dd></div>
            </dl>
            {variant.dadosFaltantes.length > 0 && <div><strong>{t("brain.dishComparison.missing")}</strong><ul>{variant.dadosFaltantes.map((text, index) => <li key={index}>{text}</li>)}</ul></div>}
            {variant.avisos.length > 0 && <ul className="bchat-dish-comparison__warnings">{variant.avisos.map((text, index) => <li key={index}>{text}</li>)}</ul>}
            <details><summary>{t("brain.dishComparison.sources")}</summary>{variant.fontes.length ? <ul>{variant.fontes.map((source, index) => <li key={index}>{source}</li>)}</ul> : <p>{t("brain.dishComparison.unknown")}</p>}</details>
            <Button variant="secondary" disabled={blocked || variant.status !== "pronta"} aria-busy={pending === variant.indice} onClick={() => void prepare(variant.indice)}>
              {prepared === variant.indice ? t("brain.dishComparison.prepared") : pending === variant.indice ? t("brain.dishComparison.preparing") : t("brain.dishComparison.prepare")}
            </Button>
          </section>
        ))}
      </div>
      {prepared !== null && <p role="status">{t("brain.dishComparison.next")}</p>}
      {!online && <p role="status">{t("brain.dishComparison.offline")}</p>}
      {!canPrepare && <p role="status">{t("brain.dishComparison.permission")}</p>}
      {expired && prepared === null && <p role="status">{t("brain.dishComparison.expired")}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
