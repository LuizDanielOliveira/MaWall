import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  CircleAlert,
  Copy,
  Globe,
  PenLine,
  Plus,
  X,
} from "lucide-react";
import {
  localDateKey,
  wallClock,
} from "../../../../lib/storefront-availability";

/*
 * A SEMANA COMO LINHA DO TEMPO 0-24 H (SPEC §1.1, D9; capturas 35 e 36).
 *
 * Cada dia e uma faixa de 24 horas com as janelas desenhadas no lugar delas,
 * a marca de AGORA no dia de hoje (no relogio da FILIAL, nao do aparelho) e o
 * texto "11:00–23:00" a direita. Tocar no dia abre a edicao ALI MESMO — sabado
 * em duas interacoes a partir do quadro (cartao Horarios + barra do sabado).
 *
 * Fechar antes de abrir e a faixa que atravessa a meia-noite (bar que fecha
 * as 02:00): a janela vai ate o fim do dia e a sobra aparece, mais clara, no
 * comeco do dia seguinte. Nada aqui recusa essa ordem — o servidor tambem nao.
 *
 * Componente sem estado de servidor: o rascunho da semana mora no painel
 * (rodape "Salvar semana") e chega por props.
 */

export type DraftWindow = {
  key: string;
  weekday: number;
  opensAt: string;
  closesAt: string;
};
export type WindowIssue = {
  opensAt: boolean;
  closesAt: boolean;
  duplicate: boolean;
};

/** Segunda a domingo: a semana como restaurante pensa, nao como `getDay()`. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const minutesOf = (value: string) =>
  HHMM.test(value)
    ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
    : null;

type Segment = { left: number; width: number; carry: boolean };

/** As faixas desenhadas num dia: as dele e a sobra da madrugada do anterior. */
function segmentsOf(windows: DraftWindow[], weekday: number): Segment[] {
  const out: Segment[] = [];
  const previous = (weekday + 6) % 7;
  for (const window of windows) {
    const start = minutesOf(window.opensAt);
    const end = minutesOf(window.closesAt);
    if (start === null || end === null) continue;
    const overnight = end <= start;
    if (window.weekday === weekday)
      out.push({
        left: (start / 1440) * 100,
        width: (((overnight ? 1440 : end) - start) / 1440) * 100,
        carry: false,
      });
    if (window.weekday === previous && overnight && end > 0)
      out.push({ left: 0, width: (end / 1440) * 100, carry: true });
  }
  return out;
}

export function WeekTimeline({
  windows,
  timezone,
  now,
  canManage,
  editing,
  onEdit,
  onChange,
  issues,
  attempted,
  maxWindows,
  head,
  newKey,
}: {
  windows: DraftWindow[];
  timezone: string;
  now: Date;
  canManage: boolean;
  editing: number | null;
  onEdit: (weekday: number | null) => void;
  onChange: (next: DraftWindow[]) => void;
  issues: Map<string, WindowIssue>;
  attempted: boolean;
  maxWindows: number;
  /** O selo de situacao (Aberta agora, Fechada...) acima da escala. */
  head?: ReactNode;
  newKey: () => string;
}) {
  const { t, i18n } = useTranslation();
  const todayKey = localDateKey(now, timezone);
  const [year, month, day] = todayKey.split("-").map(Number);
  const today = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const nowMinutes = minutesOf(wallClock(now, timezone)) ?? 0;
  const zoneName = zoneLabel(i18n.language, timezone, now);
  const editRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing === null) return;
    editRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [editing]);

  const ofDay = (weekday: number) =>
    windows.filter((window) => window.weekday === weekday);
  const textOf = (weekday: number) => {
    const list = ofDay(weekday);
    return list.length
      ? list
          .map((window) =>
            t("storefrontV5.ops.horarios.range", {
              opens: window.opensAt || "--:--",
              closes: window.closesAt || "--:--",
            }),
          )
          .join(" · ")
      : t("storefrontV5.ops.horarios.closed");
  };
  /** A faixa mais comum da semana: o palpite de quem abre um dia fechado. */
  const typical = () => {
    const count = new Map<string, number>();
    for (const window of windows)
      if (HHMM.test(window.opensAt) && HHMM.test(window.closesAt)) {
        const key = `${window.opensAt}-${window.closesAt}`;
        count.set(key, (count.get(key) ?? 0) + 1);
      }
    const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    return best ? best.split("-") : ["", ""];
  };
  const patch = (key: string, next: Partial<DraftWindow>) =>
    onChange(
      windows.map((window) =>
        window.key === key ? { ...window, ...next } : window,
      ),
    );
  const add = (weekday: number) => {
    const [opensAt, closesAt] = ofDay(weekday).length ? ["", ""] : typical();
    onChange([...windows, { key: newKey(), weekday, opensAt, closesAt }]);
  };
  const copyToAll = (weekday: number) => {
    const source = ofDay(weekday);
    const next: DraftWindow[] = [];
    for (const target of WEEK_ORDER)
      for (const window of source)
        next.push({ ...window, key: newKey(), weekday: target });
    onChange(next);
  };

  return (
    <div className="sfx-tl">
      <div className="sfx-tl__head">
        {head}
        <span className="sfx-field__hint sfx-tl__zone">
          <Globe size={14} aria-hidden="true" />
          {t("storefrontV5.ops.horarios.zone", { zone: zoneName })}
        </span>
      </div>
      <div className="sfx-tl__scale" aria-hidden="true">
        <span />
        <span className="sfx-tl__ticks">
          {[0, 6, 12, 18, 24].map((hour) => (
            <i key={hour} style={{ left: `${(hour / 24) * 100}%` }}>
              {t("storefrontV5.ops.horarios.hour", { hour })}
            </i>
          ))}
        </span>
        <span />
      </div>
      <ol className="sfx-tl__days">
        {WEEK_ORDER.map((weekday) => {
          const isToday = weekday === today;
          const dayName = t(`settings.storefront.hours.days.${weekday}`);
          const list = ofDay(weekday);
          if (editing === weekday)
            return (
              <li key={weekday}>
                <div
                  ref={editRef}
                  className="sfx-tl__edit"
                  role="group"
                  aria-label={t("storefrontV5.ops.horarios.editDay", {
                    day: dayName,
                  })}
                >
                  <div className="sfx-tl__edith">
                    <b>{dayName}</b>
                    <button
                      type="button"
                      className="sfx-linkbtn"
                      disabled={!canManage || list.length === 0}
                      onClick={() => copyToAll(weekday)}
                    >
                      <Copy size={14} aria-hidden="true" />
                      {t("storefrontV5.ops.horarios.copyAll")}
                    </button>
                    <button
                      type="button"
                      className="sfx-btn sfx-btn--ghost"
                      onClick={() => onEdit(null)}
                    >
                      <Check size={16} aria-hidden="true" />
                      {t("storefrontV5.ops.horarios.done")}
                    </button>
                  </div>
                  <div className="sfx-ranges">
                    {list.length === 0 ? (
                      <span className="sfx-closedtag">
                        {t("storefrontV5.ops.horarios.closedAllDay")}
                      </span>
                    ) : null}
                    {list.map((window) => {
                      const issue = issues.get(window.key);
                      const opensBad =
                        Boolean(issue?.opensAt) &&
                        (attempted || window.opensAt !== "");
                      const closesBad =
                        Boolean(issue?.closesAt) &&
                        (attempted || window.closesAt !== "");
                      return (
                        <span key={window.key} className="sfx-range">
                          <input
                            type="time"
                            value={window.opensAt}
                            disabled={!canManage}
                            aria-label={t("storefrontV5.ops.horarios.opens", {
                              day: dayName,
                            })}
                            aria-invalid={
                              opensBad || issue?.duplicate || undefined
                            }
                            onChange={(event) =>
                              patch(window.key, { opensAt: event.target.value })
                            }
                          />
                          <span aria-hidden="true">
                            {t("storefrontV5.ops.horarios.dash")}
                          </span>
                          <input
                            type="time"
                            value={window.closesAt}
                            disabled={!canManage}
                            aria-label={t("storefrontV5.ops.horarios.closes", {
                              day: dayName,
                            })}
                            aria-invalid={closesBad || undefined}
                            onChange={(event) =>
                              patch(window.key, {
                                closesAt: event.target.value,
                              })
                            }
                          />
                          <button
                            type="button"
                            className="sfx-range__x"
                            disabled={!canManage}
                            aria-label={t(
                              "storefrontV5.ops.horarios.removeRange",
                              {
                                range: t("storefrontV5.ops.horarios.range", {
                                  opens: window.opensAt || "--:--",
                                  closes: window.closesAt || "--:--",
                                }),
                              },
                            )}
                            onClick={() =>
                              onChange(
                                windows.filter(
                                  (item) => item.key !== window.key,
                                ),
                              )
                            }
                          >
                            <X size={15} aria-hidden="true" />
                          </button>
                        </span>
                      );
                    })}
                    <button
                      type="button"
                      className="sfx-btn"
                      disabled={
                        !canManage ||
                        list.length >= 3 ||
                        windows.length >= maxWindows
                      }
                      onClick={() => add(weekday)}
                    >
                      <Plus size={16} aria-hidden="true" />
                      {t(
                        list.length
                          ? "storefrontV5.ops.horarios.addRange"
                          : "storefrontV5.ops.horarios.openDay",
                      )}
                    </button>
                    {list.length ? (
                      <button
                        type="button"
                        className="sfx-btn sfx-btn--ghost"
                        disabled={!canManage}
                        onClick={() =>
                          onChange(
                            windows.filter((item) => item.weekday !== weekday),
                          )
                        }
                      >
                        {t("storefrontV5.ops.horarios.closeDay")}
                      </button>
                    ) : null}
                  </div>
                  {list.some((window) => {
                    const issue = issues.get(window.key);
                    return (
                      (issue?.opensAt &&
                        (attempted || window.opensAt !== "")) ||
                      (issue?.closesAt && (attempted || window.closesAt !== ""))
                    );
                  }) ? (
                    <p className="sfx-field__error" role="alert">
                      <CircleAlert size={15} aria-hidden="true" />
                      <span>{t("settings.storefront.hours.errors.time")}</span>
                    </p>
                  ) : null}
                  {list.some((window) => issues.get(window.key)?.duplicate) ? (
                    <p className="sfx-field__error" role="alert">
                      <CircleAlert size={15} aria-hidden="true" />
                      <span>
                        {t("settings.storefront.hours.errors.duplicate")}
                      </span>
                    </p>
                  ) : null}
                </div>
              </li>
            );
          const segments = segmentsOf(windows, weekday);
          const hasIssue = list.some((window) => {
            const issue = issues.get(window.key);
            return Boolean(
              issue && (issue.opensAt || issue.closesAt || issue.duplicate),
            );
          });
          return (
            <li key={weekday}>
              <button
                type="button"
                className={`sfx-tl__row${isToday ? " is-today" : ""}${hasIssue ? " is-bad" : ""}`}
                disabled={!canManage}
                aria-label={t("storefrontV5.ops.horarios.rowAria", {
                  day: dayName,
                  hours: textOf(weekday),
                })}
                onClick={() => onEdit(weekday)}
              >
                <span className="sfx-tl__d">
                  {isToday ? (
                    <small>{t("storefrontV5.ops.horarios.today")}</small>
                  ) : null}
                  {t(`storefrontV5.ops.horarios.short.${weekday}`)}
                </span>
                <span className="sfx-tl__track" aria-hidden="true">
                  {segments.map((segment, index) => (
                    <em
                      key={index}
                      className={segment.carry ? "is-carry" : undefined}
                      style={{
                        left: `${segment.left}%`,
                        width: `${segment.width}%`,
                      }}
                    />
                  ))}
                  {isToday ? (
                    <u style={{ left: `${(nowMinutes / 1440) * 100}%` }} />
                  ) : null}
                </span>
                <span
                  className={`sfx-tl__txt${list.length ? "" : " is-closed"}`}
                >
                  {textOf(weekday)}
                </span>
                <PenLine size={16} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** "Horario Padrao de Brasilia" a partir do fuso da filial, no idioma da tela. */
function zoneLabel(locale: string, timeZone: string, now: Date): string {
  try {
    const part = new Intl.DateTimeFormat(locale, {
      timeZone,
      timeZoneName: "long",
    })
      .formatToParts(now)
      .find((item) => item.type === "timeZoneName");
    return part?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}
