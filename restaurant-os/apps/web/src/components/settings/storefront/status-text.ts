import { useEffect, useState } from "react";
import type { TFunction } from "i18next";
import { relativeDay, wallClock } from "../../../lib/storefront-availability";
import type { StoreStatus } from "./signals";

/*
 * A FRASE DE CADA SINAL, num lugar so: o trilho, o cabecalho das areas, o
 * Inicio e a previa dizem "Aberta ate 23:00" do mesmo jeito. As horas saem no
 * relogio da FILIAL (o fuso do horario cadastrado), e "hoje/amanha" no
 * calendario dela — o painel aberto num notebook com outro fuso nao pode dizer
 * "abre amanha" de uma loja que abre hoje.
 */

/** "hoje as 18:00", "amanha as 11:00", "segunda-feira as 11:00". */
export function whenText(
  t: TFunction,
  locale: string,
  target: Date,
  now: Date,
  timeZone: string,
): string {
  const time = wallClock(target, timeZone);
  const day = relativeDay(target, now, timeZone);
  if (day !== "later") return t(`storefrontV5.shell.when.${day}`, { time });
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    timeZone,
  }).format(target);
  return t("storefrontV5.shell.when.later", { day: weekday, time });
}

/** A linha de situacao (S1 + S6 + S2) em texto. */
export function statusText(
  t: TFunction,
  locale: string,
  status: StoreStatus,
  now: Date,
): string {
  switch (status.kind) {
    case "noslug":
    case "off":
    case "accountDown":
    case "live":
    case "cashier":
      return t(`storefrontV5.shell.status.${status.kind}`);
    case "open":
      return status.until
        ? t("storefrontV5.shell.status.open", {
            time: wallClock(status.until, status.timezone),
          })
        : t("storefrontV5.shell.status.openNow");
    case "closed":
      return status.nextOpenAt
        ? t("storefrontV5.shell.status.closed", {
            when: whenText(t, locale, status.nextOpenAt, now, status.timezone),
          })
        : t("storefrontV5.shell.status.closedNoNext");
    case "paused":
      return t("storefrontV5.shell.status.paused", {
        time: wallClock(status.until, status.timezone),
      });
  }
}

/**
 * O relogio da aba. A situacao "Aberta ate 23:00" vira "Fechada" sozinha na
 * hora certa sem ninguem recarregar: 30 s de passo, e a frase so muda no
 * minuto.
 */
export function useNow(stepMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), stepMs);
    return () => window.clearInterval(timer);
  }, [stepMs]);
  return now;
}

/** As iniciais que a loja mostra sem logo (as mesmas da previa). */
export function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);
  return words.map((word) => word[0]?.toLocaleUpperCase() ?? "").join("");
}
