import { useMutation, useQuery } from "@tanstack/react-query";
import { Printer, PrinterCheck, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import {
  describePrintFeedWatch,
  printFeedHeartbeatInterval,
  readPrintFeedDeviceId,
} from "../../lib/print-feed-watch.js";
import "./print-feed-watch.css";

/**
 * O VIGIA DA IMPRESSAO AUTOMATICA, na tela de quem opera.
 *
 * Quem imprime a comanda e o navegador ligado na impressora — decisao do dono,
 * registrada, e este componente NAO a muda. Ele fecha o buraco dela: enquanto
 * `watching` e verdadeiro, esta aba BATE no servidor declarando que existe
 * navegador consumindo o feed; e, batendo ou nao, ela mostra o que o servidor
 * sabe sobre a filial inteira.
 *
 * A leitura e honesta por construcao: quando o servidor nao consegue
 * responder, o componente diz "nao consegui verificar" em vez de "ninguem
 * imprimindo". Um alarme falso manda o operador conferir a impressora que esta
 * boa e ensina ele a ignorar o proximo, que sera verdadeiro.
 */
export function PrintFeedWatchBadge({
  token,
  watching,
  watchingSinceMs,
}: {
  token: string;
  /** Esta aba esta consumindo o feed agora (interruptor do aparelho ligado). */
  watching: boolean;
  watchingSinceMs?: number | null;
}) {
  const { t } = useTranslation();
  const deviceId = useMemo(
    () =>
      readPrintFeedDeviceId(
        typeof window === "undefined" ? null : window.localStorage,
      ),
    [],
  );

  const statusQuery = useQuery({
    queryKey: ["print-feed-watch-status"],
    queryFn: () => api.printFeedWatchStatus(token),
    enabled: Boolean(token),
    // Silencioso e barato: e um retrato de liveness, nao dado de pedido.
    refetchInterval: 60_000,
    retry: false,
  });

  const heartbeat = useMutation({
    mutationFn: () =>
      api.printFeedHeartbeat(token, {
        deviceId,
        ...(typeof watchingSinceMs === "number"
          ? { watchingSinceMs }
          : {}),
      }),
  });

  const intervalMs = printFeedHeartbeatInterval(statusQuery.data);
  // Ref para que a troca do intervalo publicado pelo servidor nao reinicie o
  // temporizador a cada render, e para o callback ver sempre o token atual.
  const beat = useRef(heartbeat.mutate);
  beat.current = heartbeat.mutate;

  const refetchStatus = statusQuery.refetch;
  useEffect(() => {
    // Ligar ou desligar o interruptor muda o que a filial tem: perguntar de
    // novo na hora evita ate um minuto de retrato velho na tela.
    if (token) void refetchStatus();
  }, [token, watching, refetchStatus]);

  useEffect(() => {
    if (!token || !watching) return;
    // Bate JA ao ligar: esperar o primeiro intervalo deixaria a filial marcada
    // como desassistida por 45 s depois que o operador ligou a impressao.
    beat.current();
    const timer = window.setInterval(() => beat.current(), intervalMs);
    return () => window.clearInterval(timer);
  }, [token, watching, intervalMs]);

  const reading = describePrintFeedWatch(
    // Enquanto esta aba bate, a resposta do proprio batimento e o retrato mais
    // fresco que existe — e evita a janela em que a tela ainda diz
    // "desassistido" logo depois de o operador ligar o interruptor. Com o
    // interruptor DESLIGADO essa resposta vira passado: manter o retrato
    // congelado da ultima batida faria a tela jurar que este aparelho imprime.
    watching ? (heartbeat.data ?? statusQuery.data) : statusQuery.data,
    deviceId,
  );

  if (reading.tone === "unknown" && !reading.degraded) return null;

  const icon =
    reading.tone === "unattended" ? (
      <TriangleAlert size={13} aria-hidden="true" />
    ) : reading.tone === "printing-here" ? (
      <PrinterCheck size={13} aria-hidden="true" />
    ) : (
      <Printer size={13} aria-hidden="true" />
    );

  const label =
    reading.tone === "printing-here"
      ? t("orders.center.printFeed.here")
      : reading.tone === "printing-elsewhere"
        ? t("orders.center.printFeed.elsewhere", { count: reading.watchers })
        : reading.tone === "unattended"
          ? t("orders.center.printFeed.unattended")
          : t("orders.center.printFeed.unknown");

  return (
    <span
      className={`print-feed-watch is-${reading.tone}`}
      role="status"
      title={
        reading.tone === "unattended"
          ? t("orders.center.printFeed.unattendedHint")
          : undefined
      }
    >
      {icon}
      <span>{label}</span>
    </span>
  );
}
