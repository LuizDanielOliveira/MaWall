import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CirclePause, LoaderCircle } from "lucide-react";
import { wallClock } from "../../../../lib/storefront-availability";
import { useStorefrontEngine } from "../engine-context";
import { useNow } from "../status-text";
import {
  PAUSE_PRESETS,
  pauseExtendMinutes,
  pauseRemainingMinutes,
} from "./home-model";
import { useStorePause } from "./use-pause";

/*
 * PAUSAR PEDIDOS (SPEC §3, D11): a loja continua no ar, o cliente ve que esta
 * pausada e a pausa volta SOZINHA no fim do prazo. Quatro atalhos (15, 30 min,
 * 1 h, 2 h) e, pausada, "Volta as 20:12", o motivo interno, "Reabrir agora" e
 * "+15 min".
 *
 * O MOTIVO NAO CHEGA AO CLIENTE (o servidor nunca o publica). Gravar o motivo
 * com a pausa ja correndo reenvia a pausa com os minutos que faltam (para
 * cima): o fim pode andar ate um minuto, nunca encurtar.
 */
export function PauseTile() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const now = useNow(15_000);
  const hours = engine.hours.data;
  const remaining = pauseRemainingMinutes(hours, now);
  const pause = useStorePause();
  const titleId = useId();
  const reasonId = useId();
  const savedReason = hours?.pause?.reason ?? "";
  const [reason, setReason] = useState(savedReason);
  useEffect(() => setReason(savedReason), [savedReason]);
  const disabled = pause.blocked || !hours;

  return (
    <section
      className="sfx-tile sfx-tile--pause"
      aria-labelledby={titleId}
      data-tile="pause"
    >
      <div className="sfx-tile__h">
        <span className="sfx-tile__ic" aria-hidden="true">
          <CirclePause size={18} />
        </span>
        <h3 id={titleId} className="sfx-tile__title">
          {t("storefrontV5.home.pause.title")}
        </h3>
      </div>
      {remaining !== null && hours?.pause ? (
        <div className="sfx-paused" role="status">
          <p className="sfx-paused__line">
            <span className="sfx-paused__big">
              {t("storefrontV5.home.pause.back", {
                time: wallClock(new Date(hours.pause.until), hours.timezone),
              })}
            </span>
            <span className="sfx-paused__left">
              {t("storefrontV5.home.pause.left", { count: remaining })}
            </span>
          </p>
          <div className="sfx-paused__reason">
            <label className="sr-only" htmlFor={reasonId}>
              {t("storefrontV5.home.pause.reasonLabel")}
            </label>
            <input
              id={reasonId}
              type="text"
              maxLength={140}
              value={reason}
              disabled={disabled}
              placeholder={t("storefrontV5.home.pause.reasonPlaceholder")}
              onChange={(event) => setReason(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              onBlur={() => {
                const next = reason.trim();
                if (next === savedReason.trim()) return;
                pause.run({ minutes: remaining, reason: next || undefined });
              }}
            />
          </div>
          <div className="sfx-paused__row">
            <button
              type="button"
              className="sfx-btn sfx-btn--primary"
              disabled={disabled || pause.pending}
              onClick={() => pause.run({ minutes: 0 })}
            >
              {pause.pendingMinutes === 0 ? (
                <LoaderCircle
                  className="sfx-spin"
                  size={16}
                  aria-hidden="true"
                />
              ) : null}
              {t("storefrontV5.home.pause.resume")}
            </button>
            {pauseExtendMinutes(remaining) !== null ? (
              <button
                type="button"
                className="sfx-btn"
                disabled={disabled || pause.pending}
                onClick={() => {
                  const next = pauseExtendMinutes(remaining);
                  if (next !== null)
                    pause.run({
                      minutes: next,
                      reason: savedReason || undefined,
                    });
                }}
              >
                {t("storefrontV5.home.pause.plus15")}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          <p className="sfx-tile__p">{t("storefrontV5.home.pause.hint")}</p>
          <div
            className="sfx-pausegrid"
            role="group"
            aria-label={t("storefrontV5.home.pause.title")}
          >
            {PAUSE_PRESETS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className="sfx-pausebtn"
                disabled={disabled || pause.pending}
                aria-label={t("storefrontV5.home.pause.presetAria", {
                  count: minutes,
                })}
                onClick={() => pause.run({ minutes })}
              >
                {pause.pendingMinutes === minutes ? (
                  <LoaderCircle
                    className="sfx-spin"
                    size={18}
                    aria-hidden="true"
                  />
                ) : (
                  <b>{t(`storefrontV5.home.pause.preset.${minutes}`)}</b>
                )}
                <small>
                  {t(`storefrontV5.home.pause.presetUnit.${minutes}`)}
                </small>
              </button>
            ))}
          </div>
        </>
      )}
      {pause.error ? (
        <p className="sfx-tile__error" role="alert">
          {pause.error}
        </p>
      ) : engine.hours.isError ? (
        // Sem o horario nao ha como saber se a loja ja esta pausada: os
        // atalhos ficam travados e o cartao diz por que, com o gesto de tentar.
        <p className="sfx-tile__error" role="alert">
          {t("storefrontV5.home.pause.hoursFailed")}{" "}
          <button
            type="button"
            className="sfx-linkbtn"
            disabled={engine.hours.isFetching}
            onClick={() => void engine.hours.refetch()}
          >
            {t("storefrontV5.home.alerts.retry")}
          </button>
        </p>
      ) : null}
    </section>
  );
}
