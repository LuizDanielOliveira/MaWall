import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import type { StoresOverview } from "../../lib/storefront-admin-api";
import { tudoChannelsApi } from "./tudo-client";
import {
  channelPill,
  channelTakesTimedPause,
  channelsFromOverview,
  patchOverviewPause,
  type ChannelKey,
  type ChannelPill,
  type ChannelState,
} from "./tudo-channels";

/*
 * OS CANAIS NA BARRA: LER, PAUSAR, DESFAZER E REABRIR (27/11/2026).
 *
 * Um toque pausa; nao ha tela de confirmacao. Em troca, o pedido de pausa
 * ESPERA 5 s na tela antes de sair para o servidor: o botao da loja vira
 * "Desfazer". Desfazer depois de enviar nao seria confiavel -- o iFood recusa
 * apagar uma pausa recem-criada (409, uns 70 s) e a 99Food aceita uma mudanca
 * por minuto. Segurar o envio e o unico desfazer que funciona sempre.
 *
 * Fechar o painel ou clicar fora nao confirma nem cancela nada: a espera segue
 * no botao. Sair da tela no meio da espera ENVIA (quem tocou em pausar e foi
 * atender o balcao nao pode ficar com a loja aberta sem saber) -- e se esse
 * envio falhar, o aviso fica guardado e aparece quando a tela voltar.
 *
 * A REGRA QUE PROTEGE A LOJA: so se afirma "pausou" quando o parceiro disse
 * que pausou (ou que ja havia uma pausa no periodo). Qualquer outra recusa --
 * inclusive o 409 da integracao bloqueada -- e falha, com a frase do servidor.
 * E "Reabrir" so apaga pausa que ESTA tela (ou o "Pausar todas") criou: a
 * pausa do feriado agendada no portal do iFood nunca e apagada por aqui.
 */

/** A espera do Desfazer. A barra que esvazia no botao usa o mesmo tempo. */
export const CHANNEL_HOLD_MS = 5_000;
/** O parceiro leva alguns segundos para contar a mesma historia que a escrita. */
const RECONCILE_MS = 12_000;
/** Quanto um aviso de falha fica na tela depois de aparecer. */
const ISSUE_HOLD_MS = 30_000;
/** A mesma chave de Integracoes > Lojas na lente "todas": um retrato so. */
const OVERVIEW_KEY = ["integrations", "stores-overview", "all"] as const;
/** Os avisos moram no cache: sobrevivem a saida da tela no meio de um envio. */
const ISSUES_KEY = ["tudo", "channel-issues"] as const;
/** O texto que o servidor reconhece como pausa nossa ao "reabrir todas". */
export const PAUSE_DESCRIPTION = "Pausa pelo MaWall";
/** A 99Food ignora o fim; o servidor exige um numero entre 1 e 10080. */
const CLOSE_MINUTES = 10_080;
/** O unico 409 que significa "a loja ja esta parada neste periodo". */
const OVERLAP_CODE = "IFOOD_INTERRUPTION_OVERLAP";
const UNCONFIRMED_CODE = "CHANNEL_MERCHANT_PAUSE_UNCONFIRMED";

/** `minutes: null` e o fechar sem hora, que so a 99Food aceita hoje. */
export type ChannelRequest = { keys: ChannelKey[]; minutes: number | null };

/**
 * Por que um canal nao mudou:
 *  - `failed`: o servidor ou o parceiro recusou (a frase do servidor em `text`);
 *  - `unconfirmed`: o parceiro nao confirmou -- a pausa pode ou nao existir;
 *  - `foreign`: a pausa nao foi feita por esta tela e nao e apagada por aqui.
 */
export type ChannelIssue = { kind: "failed" | "unconfirmed" | "foreign"; text: string | null };
type Issues = ReadonlyMap<ChannelKey, ChannelIssue>;
const NO_ISSUES: Issues = new Map();

function conflictCode(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const payload = error.payload;
  return payload && typeof payload === "object" && "code" in payload
    ? String((payload as { code: unknown }).code)
    : "";
}

/**
 * A pausa e desta tela? No iFood, so a que tem o nosso texto e JA comecou: a
 * agendada para depois (feriado) e a criada com outro motivo ficam. Na 99Food
 * nao ha pausa com dono: a loja esta fechada ou aberta, e reabrir e reabrir.
 */
function isOurs(
  key: ChannelKey,
  pause: { description: string; start: string | null; reopenable?: boolean | null },
  nowMs: number,
): boolean {
  if (pause.reopenable === false) return false;
  if (key === "ninetynine") return true;
  if (!pause.description.startsWith(PAUSE_DESCRIPTION)) return false;
  return !pause.start || Date.parse(pause.start) <= nowMs;
}

export function useTudoChannels(input: {
  token: string | null;
  /** Pode ler o retrato das lojas (`settings.view`). Sem isso, so a loja online. */
  enabled: boolean;
  /** Pode pausar e reabrir loja de parceiro (`settings.manage`). */
  canManagePartners: boolean;
  hasStorefront: boolean;
  linkPausedUntil: string | null;
  nowMs: number;
  /** A pausa do link que a tela ja tinha (`useTudoActions().pauseStore`). */
  pauseLink: (minutes: number) => Promise<boolean>;
  errorText: (error: unknown) => string;
}) {
  const { token, enabled, canManagePartners, hasStorefront, linkPausedUntil, nowMs, pauseLink, errorText } = input;
  const queryClient = useQueryClient();
  const overviewQuery = useQuery({
    queryKey: OVERVIEW_KEY,
    queryFn: ({ signal }) => tudoChannelsApi.overview(token as string, { signal }),
    enabled: Boolean(token && enabled),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const overview = overviewQuery.data;
  const channels = useMemo<ChannelState[]>(
    () => channelsFromOverview({ overview, hasStorefront, linkPausedUntil, nowMs }),
    [hasStorefront, linkPausedUntil, nowMs, overview],
  );
  const pill = useMemo<ChannelPill>(() => channelPill(channels), [channels]);

  const [pending, setPending] = useState<ChannelRequest | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<ChannelKey>>(() => new Set());
  // O aviso guardado de um envio que falhou com a tela fechada aparece ao voltar.
  const [issues, setIssues] = useState<Issues>(() => queryClient.getQueryData<Issues>(ISSUES_KEY) ?? NO_ISSUES);
  const holdTimer = useRef<number | null>(null);
  const reconcileTimer = useRef<number | null>(null);
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const pendingRef = useRef<ChannelRequest | null>(null);
  pendingRef.current = pending;

  const mark = useCallback((keys: readonly ChannelKey[], on: boolean) => {
    setBusy((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }, []);
  /** Grava no cache E no estado: o cache vale mesmo com a tela ja desmontada. */
  const setIssue = useCallback(
    (key: ChannelKey, issue: ChannelIssue | null) => {
      const next = new Map(queryClient.getQueryData<Issues>(ISSUES_KEY) ?? NO_ISSUES);
      if (issue) next.set(key, issue);
      else next.delete(key);
      queryClient.setQueryData<Issues>(ISSUES_KEY, next);
      setIssues(next);
    },
    [queryClient],
  );
  // O aviso nao fica para sempre: some 30 s depois de aparecer (ou na proxima acao).
  useEffect(() => {
    if (issues.size === 0) return undefined;
    const timer = window.setTimeout(() => {
      queryClient.setQueryData<Issues>(ISSUES_KEY, NO_ISSUES);
      setIssues(NO_ISSUES);
    }, ISSUE_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [issues, queryClient]);

  const patchOverview = useCallback(
    (publicIds: readonly string[], until: string | null, paused: boolean) => {
      queryClient.setQueryData<StoresOverview>(OVERVIEW_KEY, (current) =>
        current ? patchOverviewPause(current, publicIds, until, paused) : current,
      );
      if (reconcileTimer.current !== null) window.clearTimeout(reconcileTimer.current);
      reconcileTimer.current = window.setTimeout(() => {
        reconcileTimer.current = null;
        void queryClient.invalidateQueries({ queryKey: OVERVIEW_KEY });
      }, RECONCILE_MS);
    },
    [queryClient],
  );

  /** Uma loja por vez, sem desfazer nada: a que falhou diz por que e as outras seguem. */
  const pausePartner = useCallback(
    async (key: ChannelKey, minutes: number | null) => {
      if (!token) return;
      const stores = (channelsRef.current.find((channel) => channel.key === key)?.stores ?? []).filter(
        (store) => store.status === "open",
      );
      const paused: string[] = [];
      const overlapped: string[] = [];
      let issue: ChannelIssue | null = null;
      for (const store of stores) {
        try {
          await api.createMerchantInterruption(token, store.publicId, {
            description: PAUSE_DESCRIPTION,
            minutes: minutes ?? CLOSE_MINUTES,
          });
          paused.push(store.publicId);
        } catch (error) {
          const code = conflictCode(error);
          if (code === OVERLAP_CODE) overlapped.push(store.publicId);
          else if (code === UNCONFIRMED_CODE) issue = { kind: "unconfirmed", text: null };
          // Todo o resto e falha: o 409 da integracao bloqueada nao pausou nada.
          else issue = { kind: "failed", text: errorText(error) };
        }
      }
      if (paused.length > 0) {
        const until = minutes === null ? null : new Date(Date.now() + minutes * 60_000).toISOString();
        patchOverview(paused, until, true);
      }
      // Ja havia uma pausa no periodo: a loja esta parada, mas a hora e a DELA
      // (a releitura traz); por ora, em pausa sem hora.
      if (overlapped.length > 0) patchOverview(overlapped, null, true);
      setIssue(key, issue);
    },
    [errorText, patchOverview, setIssue, token],
  );

  const reopenPartner = useCallback(
    async (key: ChannelKey) => {
      if (!token) return;
      const stores = (channelsRef.current.find((channel) => channel.key === key)?.stores ?? []).filter(
        (store) => store.status === "paused",
      );
      const done: string[] = [];
      let issue: ChannelIssue | null = null;
      for (const store of stores) {
        try {
          const list = await api.listMerchantInterruptions(token, store.publicId);
          // O parceiro nao respondeu: nao se sabe de quem e a pausa.
          if (!Array.isArray(list)) {
            issue = { kind: "failed", text: null };
            continue;
          }
          const ours = list.filter((pause) => isOurs(key, pause, Date.now()));
          if (ours.length === 0) {
            issue = { kind: "foreign", text: null };
            continue;
          }
          for (const pause of ours) await api.deleteMerchantInterruption(token, store.publicId, pause.id);
          // Sobrou pausa de outra origem: a loja continua parada por ela.
          if (ours.length < list.length) issue = { kind: "foreign", text: null };
          else done.push(store.publicId);
        } catch (error) {
          issue = { kind: "failed", text: errorText(error) };
        }
      }
      if (done.length > 0) patchOverview(done, null, false);
      setIssue(key, issue);
    },
    [errorText, patchOverview, setIssue, token],
  );

  const send = useCallback(
    async (request: ChannelRequest) => {
      const keys = request.keys.filter((key) => request.minutes === null || channelTakesTimedPause(key));
      mark(keys, true);
      try {
        for (const key of keys) {
          if (key === "link") {
            if (request.minutes === null) continue;
            const ok = await pauseLink(request.minutes);
            setIssue("link", ok ? null : { kind: "failed", text: null });
          } else {
            await pausePartner(key, request.minutes);
          }
        }
      } finally {
        mark(keys, false);
      }
    },
    [mark, pauseLink, pausePartner, setIssue],
  );
  const sendRef = useRef(send);
  sendRef.current = send;

  const request = useCallback((next: ChannelRequest) => {
    if (next.keys.length === 0) return;
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    setPending(next);
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      setPending(null);
      void sendRef.current(next);
    }, CHANNEL_HOLD_MS);
  }, []);

  const undo = useCallback(() => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
    setPending(null);
  }, []);

  const reopen = useCallback(
    async (keys: readonly ChannelKey[]) => {
      mark(keys, true);
      try {
        for (const key of keys) {
          if (key === "link") {
            const ok = await pauseLink(0);
            setIssue("link", ok ? null : { kind: "failed", text: null });
          } else {
            await reopenPartner(key);
          }
        }
      } finally {
        mark(keys, false);
      }
    },
    [mark, pauseLink, reopenPartner, setIssue],
  );

  // Sair da tela no meio da espera envia o que foi pedido (ver o cabecalho).
  useEffect(
    () => () => {
      if (reconcileTimer.current !== null) window.clearTimeout(reconcileTimer.current);
      if (holdTimer.current === null) return;
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
      if (pendingRef.current) void sendRef.current(pendingRef.current);
    },
    [],
  );

  return {
    /** O retrato chegou: da para desenhar os parceiros. */
    ready: enabled ? overviewQuery.data !== undefined : true,
    channels,
    pill,
    pending,
    busy,
    issues,
    canManagePartners,
    request,
    undo,
    reopen,
  };
}

export type TudoChannels = ReturnType<typeof useTudoChannels>;
