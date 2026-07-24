import { useQuery } from "@tanstack/react-query";
import { BellOff, BellRing, CheckCircle2, History } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatTime } from "../ui/formatters";
import { getTableLabel } from "../components/production/production.utils";
import { kdsQueueApi, kdsQueueKey } from "./kds-api";
import { formatElapsed, ticketCode, type KdsKind } from "./kds-model";
import { playKdsTest, primeKdsAudio } from "./kds-sounds";

/**
 * Estados vazios do KDS. No modo integrado o vazio é COMPACTO (máx. 220px) e
 * o restante da área vira informação útil (últimos concluídos). No modo
 * cozinha o vazio centraliza "LINHA LIVRE" e, após 30s, reduz o brilho para
 * poupar o painel — voltando no primeiro pedido ou toque.
 */

export function KdsEmptyIntegrated({
  token,
  kind,
  silenced,
  connectionLabel,
  onOpenHistory,
}: {
  token: string | null;
  kind: KdsKind;
  silenced: boolean;
  connectionLabel: string;
  onOpenHistory: () => void;
}) {
  const { t } = useTranslation();

  const recentQuery = useQuery({
    queryKey: [kdsQueueKey(kind), "tickets", "kds-history"],
    queryFn: () =>
      kdsQueueApi(kind).tickets(token as string, { includeFinished: true }),
    enabled: Boolean(token),
    staleTime: 30_000,
  });

  const delivered = (recentQuery.data ?? [])
    .filter((ticket) => ticket.status === "DELIVERED" && ticket.deliveredAt)
    .sort(
      (a, b) =>
        new Date(b.deliveredAt as string).getTime() -
        new Date(a.deliveredAt as string).getTime(),
    );
  const lastDelivered = delivered[0] ?? null;

  return (
    <div className="kds-empty-integrated">
      <div className="kds-empty-card">
        <CheckCircle2 size={26} aria-hidden="true" />
        <div className="kds-empty-copy">
          <strong>
            {t(kind === "bar" ? "kds.empty.barClear" : "kds.empty.kitchenClear")}
          </strong>
          <p>{t("kds.calm.body")}</p>
          <div className="kds-empty-chips">
            <span>{connectionLabel}</span>
            <span>
              {silenced ? (
                <>
                  <BellOff size={12} aria-hidden="true" /> {t("kds.empty.soundOff")}
                </>
              ) : (
                <>
                  <BellRing size={12} aria-hidden="true" /> {t("kds.empty.soundOn")}
                </>
              )}
            </span>
            {lastDelivered && (
              <span>
                {t("kds.calm.lastDone", {
                  time: formatTime(lastDelivered.deliveredAt as string),
                })}
              </span>
            )}
          </div>
        </div>
        <div className="kds-empty-actions">
          <button type="button" onClick={onOpenHistory}>
            <History size={14} aria-hidden="true" />
            {t("kds.calm.viewHistory")}
          </button>
          <button
            type="button"
            onClick={() => {
              primeKdsAudio();
              playKdsTest();
            }}
          >
            {t("kds.snd.test")}
          </button>
        </div>
      </div>

      {delivered.length > 0 && (
        <div className="kds-empty-recent">
          <strong>{t("kds.hist.title")}</strong>
          <ul>
            {delivered.slice(0, 6).map((ticket) => {
              const created = new Date(ticket.createdAt).getTime();
              const done = new Date(ticket.deliveredAt as string).getTime();
              return (
                <li key={ticket.id}>
                  <b>{ticketCode(ticket)}</b>
                  <span>{getTableLabel(ticket)}</span>
                  <span>{formatElapsed(done - created)}</span>
                  <span>{formatTime(ticket.deliveredAt as string)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

const KIOSK_DIM_AFTER_MS = 30_000;

export function KdsEmptyKiosk({
  connectionLabel,
  silenced,
}: {
  connectionLabel: string;
  silenced: boolean;
}) {
  const { t } = useTranslation();
  const [dimmed, setDimmed] = useState(false);

  useEffect(() => {
    let timer = window.setTimeout(() => setDimmed(true), KIOSK_DIM_AFTER_MS);
    // Um toque acorda a tela E re-arma o timer — o dim volta a poupar o
    // painel depois de mais 30s parado, quantas vezes for preciso.
    const wake = () => {
      setDimmed(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setDimmed(true), KIOSK_DIM_AFTER_MS);
    };
    window.addEventListener("pointerdown", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", wake);
    };
  }, []);

  return (
    <div className={`kds-empty-kiosk${dimmed ? " is-dimmed" : ""}`}>
      <p className="kds-empty-kiosk-title">{t("kds.calm.kioskTitle")}</p>
      <p className="kds-empty-kiosk-sub">{t("kds.calm.kioskBody")}</p>
      <div className="kds-empty-chips">
        <span>{connectionLabel}</span>
        <span>
          {silenced ? t("kds.empty.soundOff") : t("kds.empty.soundOn")}
        </span>
      </div>
    </div>
  );
}
