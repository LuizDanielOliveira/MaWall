import "./tudo-panels-locale";
import "./tudo-panels.css";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Lock, Minus, Plus, Search } from "lucide-react";
import { api, type Product, type StorefrontConfig } from "../../lib/api";
import { trapTabKey } from "../../lib/focus-trap";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { timedPauseTargets, type ChannelKey, type ChannelState } from "./tudo-channels";
import type { ChannelIssue, TudoChannels } from "./use-tudo-channels";
import { clock } from "./tudo-view";

/*
 * OS PAINEIS DA BARRA DA TELA DE TUDO (27/11/2026): canais, esgotados e prazo.
 *
 * Nenhum abre gaveta nem escurece a tela: cada um e um painel pequeno, preso
 * ao botao que o abriu, e o quadro de pedidos continua a vista. O arquivo
 * chega por `import()` no primeiro toque (o texto dele viaja junto, em
 * `tudo-panels-locale.ts`): a abertura da rota nao paga por ele.
 *
 * Teclado: o foco entra no painel, o Tab fica dentro dele, Esc fecha e devolve
 * o foco ao botao. Clicar fora fecha -- e nao confirma nem cancela nada: o
 * pedido de pausa espera no proprio botao da loja (`use-tudo-channels.ts`).
 */

export type TudoPanelName = "channels" | "soldout" | "leadtime";

const PAUSE_OPTIONS = [15, 30, 60] as const;
const PREFIX = "tudoPanels";

function Frame({
  anchor,
  label,
  align,
  width,
  onClose,
  children,
}: {
  anchor: HTMLElement;
  label: string;
  align: "start" | "end";
  width: number;
  onClose: (restoreFocus: boolean) => void;
  children: ReactNode;
}) {
  const portal = useSectionPortalTarget();
  const ref = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number; origin: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const panel = ref.current;
      if (!panel) return;
      const rect = anchor.getBoundingClientRect();
      const size = panel.getBoundingClientRect();
      const left = Math.max(
        8,
        Math.min(window.innerWidth - size.width - 8, align === "start" ? rect.left : rect.right - size.width),
      );
      setPlace({ top: rect.bottom + 8, left, origin: Math.round(rect.left + rect.width / 2 - left) });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [align, anchor]);

  // O foco entra no painel assim que ele tem lugar (antes disso esta fora da tela).
  const placed = place !== null;
  useEffect(() => {
    if (!placed) return;
    const panel = ref.current;
    // No campo de busca quando ha um; senao no proprio painel -- nunca num
    // botao de acao: um Enter ainda apertado nao pode pedir uma pausa.
    (panel?.querySelector<HTMLElement>("input") ?? panel)?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || ref.current?.contains(target) || anchor.contains(target)) return;
      onClose(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [anchor, onClose]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    trapTabKey(event);
  };

  return createPortal(
    <div
      ref={ref}
      className="tudo-pop"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-ui-version="2"
      data-ui-scope="portal"
      data-placed={place ? "" : undefined}
      style={
        place
          ? { top: place.top, left: place.left, width, transformOrigin: `${place.origin}px 0` }
          : { top: -9999, left: -9999, width }
      }
      onKeyDown={onKeyDown}
    >
      {children}
    </div>,
    portal ?? document.body,
  );
}

/* ------------------------------ Canais --------------------------------- */

function ChannelMark({ channel }: { channel: ChannelKey }) {
  const { t } = useTranslation();
  return (
    <span className="tudo-chan-logo" data-ch={channel} data-size="md" aria-hidden="true">
      {t(`tudo.top.chanMark.${channel}`)}
    </span>
  );
}

function issueText(issue: ChannelIssue, t: (key: string) => string): string {
  if (issue.kind === "failed") return issue.text ?? t(`${PREFIX}.channels.failed`);
  return t(`${PREFIX}.channels.${issue.kind}`);
}

function stateLine(
  channel: ChannelState,
  t: (key: string, options?: Record<string, unknown>) => string,
): { text: string; tone: "ok" | "warn" | "muted" } {
  if (channel.status === "open") return { text: t(`${PREFIX}.channels.receiving`), tone: "ok" };
  if (channel.status === "closed") return { text: t(`${PREFIX}.channels.partnerClosed`), tone: "muted" };
  if (channel.status === "unknown") return { text: t(`${PREFIX}.channels.noAnswer`), tone: "muted" };
  // Em pausa: pela metade (algumas marcas), com hora comum, ou sem hora (99Food).
  if (channel.stores.length > 1 && channel.pausedStores < channel.stores.length) {
    return {
      text: t(`${PREFIX}.channels.partial`, { paused: channel.pausedStores, total: channel.stores.length }),
      tone: "warn",
    };
  }
  if (channel.until) return { text: t(`${PREFIX}.channels.pausedUntil`, { time: clock(channel.until) }), tone: "warn" };
  return { text: t(`${PREFIX}.channels.${channel.key === "ninetynine" ? "closedNoTime" : "paused"}`), tone: "warn" };
}

function ChannelsPanel({
  channels,
  canPauseLink,
  onClose,
}: {
  channels: TudoChannels;
  /** `branch.manage`: a pausa do link. A dos parceiros e `channels.canManagePartners`. */
  canPauseLink: boolean;
  onClose: (restoreFocus: boolean) => void;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<ChannelKey | null>(null);
  const may = useCallback(
    (key: ChannelKey) => (key === "link" ? canPauseLink : channels.canManagePartners),
    [canPauseLink, channels.canManagePartners],
  );
  const targets = useMemo(() => timedPauseTargets(channels.channels).filter(may), [channels.channels, may]);
  const name = (key: ChannelKey) => t(`tudo.top.chanName.${key}`);
  const ask = (keys: ChannelKey[], minutes: number | null) => {
    channels.request({ keys, minutes });
    // O painel fecha e o botao da loja vira o Desfazer: o foco volta para ele.
    onClose(true);
  };
  const chips = (keys: ChannelKey[]) => (
    <div className="tudo-pop-quick">
      <span>{t(`${PREFIX}.channels.pause`)}</span>
      {PAUSE_OPTIONS.map((minutes) => (
        <button key={minutes} type="button" className="tudo-pop-chip" onClick={() => ask(keys, minutes)}>
          {t(`${PREFIX}.channels.minutes${minutes}`)}
        </button>
      ))}
    </div>
  );

  const current = view ? channels.channels.find((channel) => channel.key === view) : null;
  if (current && current.status === "open") {
    return (
      <>
        <div className="tudo-pop-head">
          <button
            type="button"
            className="tudo-pop-back"
            aria-label={t(`${PREFIX}.back`)}
            onClick={() => setView(null)}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <ChannelMark channel={current.key} />
          <p className="tudo-pop-title">{t(`${PREFIX}.channels.only.${current.key}`)}</p>
        </div>
        {current.key === "ninetynine" ? (
          <button type="button" className="tudo-pop-act" data-tone="danger" onClick={() => ask(["ninetynine"], null)}>
            <Lock size={17} aria-hidden="true" />
            <span>
              <b>{t(`${PREFIX}.channels.close99`)}</b>
              <small>{t(`${PREFIX}.channels.close99Hint`)}</small>
            </span>
          </button>
        ) : (
          chips([current.key])
        )}
      </>
    );
  }

  const has99 = channels.channels.some((channel) => channel.key === "ninetynine");
  const anyPartner = channels.channels.some((channel) => channel.key !== "link");
  return (
    <>
      <p className="tudo-pop-title">{t(`${PREFIX}.channels.title`)}</p>
      {targets.length > 0 ? (
        <>
          <p className="tudo-pop-label">
            {targets.length > 1
              ? t(`${PREFIX}.channels.together`, { first: name(targets[0]), second: name(targets[1]) })
              : t(`${PREFIX}.channels.single`, { name: name(targets[0]) })}
          </p>
          {chips(targets)}
          <div className="tudo-pop-rule" />
        </>
      ) : null}
      <div className="tudo-pop-lines">
        {channels.channels.map((channel) => {
          const line = stateLine(channel, t);
          const issue = channels.issues.get(channel.key);
          const busy = channels.busy.has(channel.key);
          const text = (
            <>
              <ChannelMark channel={channel.key} />
              <span className="tudo-pop-text">
                <b>{name(channel.key)}</b>
                {issue ? (
                  <small data-tone="danger" role="alert">
                    {issueText(issue, t)}
                  </small>
                ) : (
                  <small data-tone={line.tone}>{busy ? t(`${PREFIX}.channels.working`) : line.text}</small>
                )}
              </span>
            </>
          );
          if (busy || !may(channel.key) || channel.status === "closed" || channel.status === "unknown") {
            return (
              <div key={channel.key} className="tudo-pop-line">
                {text}
              </div>
            );
          }
          if (channel.status === "paused") {
            return (
              <div key={channel.key} className="tudo-pop-line">
                {text}
                <button type="button" className="tudo-pop-link" onClick={() => void channels.reopen([channel.key])}>
                  {t(`${PREFIX}.channels.reopen`)}
                </button>
              </div>
            );
          }
          return (
            <button
              key={channel.key}
              type="button"
              className="tudo-pop-line tudo-pop-linebtn"
              aria-label={t(`${PREFIX}.channels.only.${channel.key}`)}
              onClick={() => setView(channel.key)}
            >
              {text}
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {anyPartner && !channels.canManagePartners ? (
        <p className="tudo-pop-note">{t(`${PREFIX}.channels.noPartnerAccess`)}</p>
      ) : has99 && targets.length > 0 ? (
        <p className="tudo-pop-note">{t(`${PREFIX}.channels.note99`)}</p>
      ) : null}
    </>
  );
}

/* ----------------------------- Esgotados ------------------------------- */

const SOLD_OUT_ROWS = 6;

type SoldOutRow = { id: string; name: string; detail: string };

function useDebounced(value: string, ms: number): string {
  const [late, setLate] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(value), ms);
    return () => window.clearTimeout(timer);
  }, [ms, value]);
  return late;
}

function SoldOutPanel({
  token,
  unavailable,
  has99,
  errorText,
}: {
  token: string;
  /** Os produtos fora de venda agora (a consulta mora na tela, para o numero da barra). */
  unavailable: readonly Product[];
  has99: boolean;
  errorText: (error: unknown) => string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [term, setTerm] = useState("");
  const search = useDebounced(term.trim(), 250);
  const searching = search.length >= 2;
  // O que ESTA pessoa mudou com o painel aberto: a linha muda no lugar, sem pular.
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  // Um conjunto, nao um id: dois itens tocados em seguida esperam cada um o seu envio.
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [failure, setFailure] = useState<{ id: string; text: string } | null>(null);
  const searchQuery = useQuery({
    queryKey: ["products", "tudo", "search", search],
    queryFn: () => api.products(token, { search, isActive: true }),
    enabled: searching,
    staleTime: 30_000,
  });

  // As linhas sao as de quando o painel abriu: quem devolve um item a venda nao
  // o ve sair de baixo do dedo (a linha muda no lugar).
  const [rows] = useState<SoldOutRow[]>(() =>
    unavailable.slice(0, SOLD_OUT_ROWS).map((product) => ({
      id: product.id,
      name: product.name,
      detail: product.category?.name ?? "",
    })),
  );
  const outIds = useMemo(() => new Set(unavailable.map((product) => product.id)), [unavailable]);
  const isOut = (id: string) => changed.get(id) ?? outIds.has(id);

  const toggle = async (id: string) => {
    const next = !isOut(id);
    setBusy((current) => new Set(current).add(id));
    setFailure(null);
    setChanged((current) => new Map(current).set(id, next));
    try {
      await api.updateProductAvailability(token, id, !next);
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    } catch (error) {
      setChanged((current) => new Map(current).set(id, !next));
      setFailure({ id, text: errorText(error) });
    } finally {
      setBusy((current) => {
        const rest = new Set(current);
        rest.delete(id);
        return rest;
      });
    }
  };

  const row = (item: SoldOutRow) => {
    const out = isOut(item.id);
    const failed = failure?.id === item.id ? failure.text : null;
    return (
      <div key={item.id} className="tudo-pop-line" data-out={out ? "" : undefined}>
        <span className="tudo-pop-text">
          <b>{item.name}</b>
          {failed ? (
            <small data-tone="danger" role="alert">
              {failed}
            </small>
          ) : (
            <small data-tone={out ? "warn" : undefined}>{out ? t(`${PREFIX}.soldOut.out`) : item.detail}</small>
          )}
        </span>
        <button
          type="button"
          className="tudo-pop-link"
          data-tone={out ? undefined : "quiet"}
          disabled={busy.has(item.id)}
          onClick={() => void toggle(item.id)}
        >
          {t(`${PREFIX}.soldOut.${out ? "back" : "markOut"}`)}
        </button>
      </div>
    );
  };

  let body: ReactNode;
  if (searching) {
    const found = searchQuery.data ?? [];
    const shown = found.slice(0, SOLD_OUT_ROWS - 2);
    body = searchQuery.isPending ? (
      <p className="tudo-pop-note">{t(`${PREFIX}.soldOut.searching`)}</p>
    ) : shown.length === 0 ? (
      <p className="tudo-pop-note">{t(`${PREFIX}.soldOut.none`, { term: search })}</p>
    ) : (
      <>
        <div className="tudo-pop-lines">
          {shown.map((product) => row({ id: product.id, name: product.name, detail: product.category?.name ?? "" }))}
        </div>
        {found.length > shown.length ? (
          <p className="tudo-pop-note">{t(`${PREFIX}.soldOut.more`, { count: found.length - shown.length })}</p>
        ) : null}
      </>
    );
  } else {
    // Fora de venda que NAO esta numa linha desenhada (os que nao couberam e os
    // esgotados pela busca, que ja mostrou a propria linha).
    const drawn = new Set(rows.map((item) => item.id));
    const hidden = [...new Set([...outIds, ...changed.keys()])].filter((id) => isOut(id) && !drawn.has(id)).length;
    body = (
      <>
        {rows.length > 0 ? (
          <>
            <p className="tudo-pop-label">{t(`${PREFIX}.soldOut.outNow`)}</p>
            <div className="tudo-pop-lines">{rows.map(row)}</div>
          </>
        ) : null}
        {hidden > 0 ? <p className="tudo-pop-note">{t(`${PREFIX}.soldOut.moreOut`, { count: hidden })}</p> : null}
        {rows.length === 0 && hidden === 0 ? <p className="tudo-pop-note">{t(`${PREFIX}.soldOut.empty`)}</p> : null}
      </>
    );
  }

  const anyOut = unavailable.length > 0 || [...changed.values()].some(Boolean);
  return (
    <>
      <p className="tudo-pop-title">{t(`${PREFIX}.soldOut.title`)}</p>
      <label className="tudo-search tudo-pop-find">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={term}
          placeholder={t(`${PREFIX}.soldOut.placeholder`)}
          aria-label={t(`${PREFIX}.soldOut.searchLabel`)}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTerm(event.target.value)}
        />
      </label>
      {body}
      {has99 && anyOut ? (
        <>
          <div className="tudo-pop-rule" />
          <p className="tudo-pop-note" data-tone="warn">
            {t(`${PREFIX}.soldOut.note99`)}
          </p>
        </>
      ) : null}
    </>
  );
}

/* ------------------------------- Prazo --------------------------------- */

const STEP = 5;
const PREP_FLOOR = 5;
const PREP_CEILING = 240;
const SAVE_AFTER_MS = 700;

function LeadTimePanel({
  token,
  config,
  errorText,
}: {
  token: string;
  config: StorefrontConfig;
  errorText: (error: unknown) => string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [range, setRange] = useState({ min: config.prepMinutesMin, max: config.prepMinutesMax });
  const [state, setState] = useState<"idle" | "saving" | "saved" | { error: string }>("idle");
  const extra = config.deliveryExtraMinutes;
  const timer = useRef<number | null>(null);
  const waiting = useRef<{ min: number; max: number } | null>(null);
  /** O numero do ultimo envio: a resposta de um envio antigo nao mexe em nada. */
  const sendSeq = useRef(0);
  /** O ultimo par que o servidor confirmou: para onde o painel volta na falha. */
  const confirmed = useRef({ min: config.prepMinutesMin, max: config.prepMinutesMax });

  const save = useCallback(
    async (next: { min: number; max: number }) => {
      waiting.current = null;
      const seq = (sendSeq.current += 1);
      setState("saving");
      try {
        // O par sempre junto: o servidor compara o minimo com o maximo gravado.
        const saved = await api.storefront.update(token, { prepMinutesMin: next.min, prepMinutesMax: next.max });
        if (seq !== sendSeq.current) return;
        confirmed.current = { min: saved.prepMinutesMin, max: saved.prepMinutesMax };
        queryClient.setQueryData(["storefront-config"], saved);
        // As mesmas chaves que o salvar de Configuracoes > Loja invalida: a
        // Producao e a previa publicada leem o mesmo tempo de preparo.
        for (const queryKey of [["storefront-config"], ["branch-settings"], ["storefront-v5-published"]]) {
          void queryClient.invalidateQueries({ queryKey });
        }
        setState("saved");
      } catch (error) {
        if (seq !== sendSeq.current) return;
        // O painel e a barra voltam juntos ao que o servidor tem.
        setRange(confirmed.current);
        queryClient.setQueryData<StorefrontConfig>(["storefront-config"], (current) =>
          current
            ? { ...current, prepMinutesMin: confirmed.current.min, prepMinutesMax: confirmed.current.max }
            : current,
        );
        void queryClient.invalidateQueries({ queryKey: ["storefront-config"] });
        setState({ error: errorText(error) });
      }
    },
    [errorText, queryClient, token],
  );
  const saveRef = useRef(save);
  saveRef.current = save;

  const move = (delta: number) => {
    const min = range.min + delta;
    const max = range.max + delta;
    if (min < PREP_FLOOR || max > PREP_CEILING) return;
    const next = { min, max };
    setRange(next);
    // A barra mostra o numero novo na hora; a gravacao espera a pessoa parar de tocar.
    queryClient.setQueryData<StorefrontConfig>(["storefront-config"], (current) =>
      current ? { ...current, prepMinutesMin: min, prepMinutesMax: max } : current,
    );
    waiting.current = next;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void saveRef.current(next);
    }, SAVE_AFTER_MS);
  };

  // Fechar o painel antes de gravar grava mesmo assim.
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      if (waiting.current) void saveRef.current(waiting.current);
    },
    [],
  );

  return (
    <>
      <p className="tudo-pop-title">{t(`${PREFIX}.leadTime.title`)}</p>
      <div className="tudo-pop-dial">
        <button
          type="button"
          aria-label={t(`${PREFIX}.leadTime.less`)}
          disabled={range.min - STEP < PREP_FLOOR}
          onClick={() => move(-STEP)}
        >
          <Minus size={16} aria-hidden="true" />
        </button>
        <output aria-live="polite">
          <b>{t(`${PREFIX}.leadTime.range`, { min: range.min + extra, max: range.max + extra })}</b>
          <small>{t(`${PREFIX}.leadTime.delivery`)}</small>
        </output>
        <button
          type="button"
          aria-label={t(`${PREFIX}.leadTime.more`)}
          disabled={range.max + STEP > PREP_CEILING}
          onClick={() => move(STEP)}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>
      <p className="tudo-pop-note" data-center="">
        {t(`${PREFIX}.leadTime.pickup`, { min: range.min, max: range.max })}
      </p>
      <div className="tudo-pop-rule" />
      {typeof state === "object" ? (
        <p className="tudo-pop-note" data-tone="danger" role="alert">
          {state.error}
        </p>
      ) : (
        <p className="tudo-pop-note" role="status">
          {state === "saved" ? t(`${PREFIX}.leadTime.saved`) : t(`${PREFIX}.leadTime.note`)}
        </p>
      )}
    </>
  );
}

/* ------------------------------- Porta --------------------------------- */

export default function TudoPanels({
  name,
  anchor,
  onClose,
  token,
  channels,
  canPauseLink,
  unavailable,
  config,
  errorText,
}: {
  name: TudoPanelName;
  anchor: HTMLElement;
  onClose: (restoreFocus: boolean) => void;
  token: string;
  channels: TudoChannels;
  canPauseLink: boolean;
  unavailable: readonly Product[];
  config: StorefrontConfig | undefined;
  errorText: (error: unknown) => string;
}) {
  const { t } = useTranslation();
  const has99 = channels.channels.some((channel) => channel.key === "ninetynine");
  if (name === "channels") {
    return (
      <Frame anchor={anchor} label={t(`${PREFIX}.channels.title`)} align="start" width={332} onClose={onClose}>
        <ChannelsPanel channels={channels} canPauseLink={canPauseLink} onClose={onClose} />
      </Frame>
    );
  }
  if (name === "soldout") {
    return (
      <Frame anchor={anchor} label={t(`${PREFIX}.soldOut.title`)} align="end" width={352} onClose={onClose}>
        <SoldOutPanel token={token} unavailable={unavailable} has99={has99} errorText={errorText} />
      </Frame>
    );
  }
  if (!config) return null;
  return (
    <Frame anchor={anchor} label={t(`${PREFIX}.leadTime.title`)} align="end" width={304} onClose={onClose}>
      <LeadTimePanel token={token} config={config} errorText={errorText} />
    </Frame>
  );
}
