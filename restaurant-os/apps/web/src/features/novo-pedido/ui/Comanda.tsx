import "../novo-pedido-comanda.css";
import { useLayoutEffect, useRef } from "react";
import { Bike, Clock, FileText, Lock, MoreHorizontal, ShoppingBag, Ticket, User, UtensilsCrossed } from "lucide-react";
import { useNp } from "../np-context";
import type { PayMethod } from "../model/draft";
import { addressOf, arrivalAt, quoteReady } from "../model/entrega";
import { formatTime } from "../../../ui/formatters";
import { Money } from "./bits";
import { payText } from "./pay-text";
import { roveKeys } from "./rove";
import {
  AdjustButton,
  CardKind,
  CartFull,
  CartMenu,
  CartNotices,
  CashChips,
  Falta,
  LaterMethod,
  NoteBox,
  PayCompact,
  PayStatus,
  Primary,
  QuemMesa,
  QuemPede,
  Totals,
  WalletAsk,
  WalletHint,
  Who,
} from "./Sacola";
import { cartRows, METHODS, noteState } from "./sacola-parts";

/*
 * A COMANDA VIVA (prototipo aprovado em 13/11/2026; so de 1280 px para cima):
 * a coluna da direita do Novo pedido, de cima para baixo:
 * - o cartao "para quem" (balcao: o nome para chamar; retirada: nome e
 *   telefone lado a lado, sem passo 1; entrega e mesa: o resumo que abre o
 *   passo 1, F2);
 * - as linhas, com o "- qtd +" sempre a vista; elas ROLAM quando nao cabem
 *   (decisao 7, lista branca `.np-lines`); na Mesa, a faixa "Ja na conta";
 * - a doca: Observacao, Ajustes e o "...", o pagamento SEMPRE aberto numa
 *   linha de botoes (com o complemento so quando faz sentido), os totais com
 *   o TOTAL grande (decisao 8) e o botao final, que nunca fica morto: faltando
 *   algo, ele diz o que e leva ate o campo.
 * As regras sao as da Sacola de hoje (as pecas vem de `Sacola.tsx`); abaixo
 * de 1280 px a Sacola continua igual. Comentario sem acento (catraca de i18n).
 */

export function Comanda() {
  const np = useNp();
  const { t, ui, draft } = np;
  const { rows, held, openKey, building, montando } = cartRows(np);
  const listRef = useRef<HTMLDivElement | null>(null);
  const count = draft.lines.length + held.length;
  const lastCount = useRef(count);
  // Linha nova: a lista desce ate ela (prototipo). Linha que ganhou mais um:
  // fica a vista, sem pular a lista inteira.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && count > lastCount.current) list.scrollTop = list.scrollHeight;
    lastCount.current = count;
  }, [count]);
  // A lista encolheu (a doca cresceu com o troco, o aviso do caixa): quem
  // estava no fim continua no fim, com as ultimas linhas inteiras a vista.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    let atEnd = true;
    const onScroll = () => {
      atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
    };
    const observer = new ResizeObserver(() => {
      if (atEnd) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list);
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", onScroll);
    };
  }, []);
  const freshKey = ui.fresh?.key ?? null;
  const freshN = ui.fresh?.n ?? 0;
  useLayoutEffect(() => {
    if (!freshKey) return;
    const row = [...(listRef.current?.children ?? [])].find((kid) => (kid as HTMLElement).dataset.k === freshKey);
    (row as HTMLElement | undefined)?.scrollIntoView?.({ block: "nearest" });
  }, [freshKey, freshN]);

  const empty = !draft.lines.length && !held.some((item) => item.key !== openKey) && !ui.removed && !ui.heldUndo;
  // Mesa: o que ja esta na conta mora aqui, no topo das linhas (um lugar so
  // para o valor, M2: os totais nao repetem e, no passo 1, o cartao da mesa
  // ja o mostra).
  const onBill = draft.channel === "mesa" && draft.table && !draft.created && ui.tab !== "client" ? np.mesa.onBill : null;
  const stuck = draft.submit.state === "payfail" || draft.submit.state === "payunknown";
  return (
    <>
      <WhoCard />
      {ui.cartFull ? <CartFull key={`full${ui.cartFull}`} /> : null}
      <CartNotices />
      <div className="np-lines npk-lines" ref={listRef}>
        {onBill ? (
          <p className="npk-had" id="np-table-now">
            <span>{t("novoPedido.mesa.alreadyOnBill", { code: draft.table?.code ?? "" })}</span>
            <b>
              <Money text={np.money(onBill)} />
            </b>
          </p>
        ) : null}
        {rows}
        {empty ? (
          <div className="npk-nil">
            <span className="npk-ring" aria-hidden="true">
              <ShoppingBag size={22} />
            </span>
            {building ? (
              <b>{t("novoPedido.cart.emptyBuild")}</b>
            ) : (
              <>
                <b>{t("novoPedido.cart.emptyTitle")}</b>
                <span>{t("novoPedido.cart.emptyHint")}</span>
              </>
            )}
          </div>
        ) : null}
      </div>
      <div className="npk-dock">
        <Mini montando={montando} />
        {ui.noteOpen && !draft.created ? <NoteBox /> : null}
        <PayOpen />
        <Totals novo />
        <div className="np-foot npk-foot">
          <PayStatus />
          {stuck ? null : (
            <>
              <Falta novo />
              <Primary />
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** O cartao "para quem": o rotulo do canal (com a previsao) e o conteudo. */
function WhoCard() {
  const np = useNp();
  const { t, draft } = np;
  const channel = draft.channel;
  let Icon = User;
  let label = t("novoPedido.who.counterTitle");
  let tag = t("novoPedido.who.optionalTag");
  let body = <Who novo />;
  if (channel === "retirada") {
    Icon = ShoppingBag;
    label = t("novoPedido.who.pickupTitle");
    tag = np.prepMinutes ? t("novoPedido.extras.readyIn", { minutes: np.prepMinutes }) : t("novoPedido.extras.readyAsap");
  } else if (channel === "entrega") {
    const quote = quoteReady(addressOf(draft));
    const arrival = quote && !quote.out ? arrivalAt(Date.now(), np.prepMinutes, quote.etaMinutes) : null;
    Icon = Bike;
    label = t("novoPedido.entrega.forTitle");
    // Sem o preparo do servidor (ou sem a taxa), nada de horario prometido.
    tag = arrival ? t("novoPedido.extras.arrives", { time: formatTime(arrival) }) : t("novoPedido.extras.deliverNow");
    body = <QuemPede />;
  } else if (channel === "mesa") {
    Icon = UtensilsCrossed;
    label = t("novoPedido.mesa.step1");
    tag = t("novoPedido.mesa.forTag");
    body = <QuemMesa />;
  }
  return (
    <div className="npk-who">
      <p className="npk-wt">
        <Icon size={16} aria-hidden="true" />
        <span>{label}</span>
        {tag ? <b>{tag}</b> : null}
      </p>
      {body}
    </div>
  );
}

/** A linha pequena da doca: Observacao (abre no lugar), Ajustes e o "...". */
function Mini({ montando }: { montando: number }) {
  const np = useNp();
  const { t, draft, ui, setUi } = np;
  const { dropped, allowed } = noteState(np);
  return (
    <div className="npk-mini">
      {!draft.created && allowed ? (
        <button
          type="button"
          className="np-xbtn"
          id="np-note-btn"
          aria-expanded={ui.noteOpen}
          data-on={draft.note ? "" : undefined}
          data-tone={dropped ? "warn" : undefined}
          onClick={() => {
            if (ui.noteOpen) {
              setUi({ noteOpen: false });
              return;
            }
            setUi({ noteOpen: true });
            np.act.focus("#np-note");
          }}
        >
          <FileText size={16} aria-hidden="true" />
          <span className="npk-mtx">
            {dropped
              ? t("novoPedido.extras.noteNotSent")
              : draft.note
                ? t("novoPedido.extras.noteShort", { note: draft.note })
                : t("novoPedido.extras.note")}
          </span>
        </button>
      ) : null}
      <AdjustButton />
      {montando ? (
        <span className="np-ghost-pill" aria-live="polite">
          {t("novoPedido.cart.building", { count: montando })}
        </span>
      ) : null}
      <span className="npk-sp" />
      <button
        type="button"
        className="np-icon-btn"
        id="np-cartmenu"
        aria-label={t("novoPedido.cart.menu")}
        aria-haspopup="menu"
        aria-expanded={ui.pop?.id === "cart"}
        onClick={(event) => np.act.openPop({ id: "cart" }, event.currentTarget)}
      >
        <MoreHorizontal size={20} aria-hidden="true" />
      </button>
      {ui.pop?.id === "cart" ? <CartMenu /> : null}
    </div>
  );
}

type PayOption = { id: PayMethod | "later"; icon: typeof Clock; key: string };

/**
 * O pagamento SEMPRE aberto (prototipo): os botoes numa linha e, embaixo, so
 * o complemento que faz sentido. As regras sao as de hoje: o balcao cobra
 * agora (dinheiro: o valor recebido; cartao: credito ou debito) ou depois
 * ("vai pagar com", opcional); a retirada so anota como vai pagar; a entrega
 * pede a forma (o vale so com a configuracao); a mesa paga na mesa.
 */
function PayOpen() {
  const np = useNp();
  const { t, draft } = np;
  const pay = draft.payment;
  const channel = draft.channel;
  const state = draft.submit.state;
  const frozen = state === "sending" || state === "unknown" || state === "ok" || state === "elsewhere";
  const created = Boolean(draft.created);
  if (channel === "mesa" && !created) {
    return (
      <section className="np-pay npk-pay">
        <p className="npk-payh">
          <b>{t("novoPedido.pay.tableTitle")}</b>
          <span>{t("novoPedido.pay.tableHelp")}</span>
        </p>
      </section>
    );
  }
  // A observacao aberta: o pagamento vira uma linha (68).
  if (np.ui.noteOpen && !created) return <PayCompact frozen={frozen} />;
  const patch = (value: Partial<typeof pay>) => np.dispatch({ type: "payment", patch: value });
  const entrega = channel === "entrega" && !created;
  const charging = created || (channel === "balcao" && pay.mode === "agora");
  const head = (title: string, sub: string, missingPay?: boolean) => (
    <p className="npk-payh">
      <b>{t(title)}</b>
      <span className={missingPay === undefined ? undefined : missingPay ? "np-req" : "np-reqok"}>{t(sub)}</span>
    </p>
  );
  if (channel === "balcao" && !np.canReceive && !created) {
    return (
      <section className="np-pay npk-pay">
        {head("novoPedido.pay.laterTitle", "novoPedido.pay.laterSub")}
        <p className="np-msg">
          <Lock size={16} aria-hidden="true" />
          {t("novoPedido.pay.noReceive")}
        </p>
        <LaterMethod frozen={frozen} />
      </section>
    );
  }
  const later: PayOption = { id: "later", icon: Clock, key: "later" };
  const voucher: PayOption = { id: "vale", icon: Ticket, key: "voucher" };
  // O Vale e so da entrega (com a loja que o aceita): trocar de canal limpa a
  // forma que o canal novo nao aceita (`setChannel`). Criado, o recebimento
  // de um vale que ja estava escolhido segue a vista.
  const options: PayOption[] = entrega
    ? [...METHODS, ...(np.acceptsVoucher ? [voucher] : [])]
    : created
      ? [...METHODS, ...(pay.method === "vale" ? [voucher] : [])]
      : [...METHODS, later];
  const selected =
    entrega || created ? pay.method : channel === "retirada" ? pay.method ?? "later" : pay.mode === "depois" ? "later" : pay.method;
  const active = Math.max(0, options.findIndex((option) => option.id === selected));
  // O texto de apoio da forma escolhida ("Pix · confirme o pagamento", "Cartao
  // · credito na maquininha"), numa linha sob os botoes (o da Sacola de hoje).
  const said = pay.method ? payText(np) : null;
  const sayLine = said ? [said.main, entrega ? "" : said.sub].filter(Boolean).join(" · ") : "";
  // Recebimento que falhou ou ficou sem resposta: a forma muda so pelo "Outra forma".
  const locked = frozen || state === "payfail" || state === "payunknown";
  const pick = (id: PayOption["id"]) => {
    // Os botoes sao radios: tocar no escolhido nao apaga o valor ja dado.
    if (id === selected) return;
    if (id === "later") {
      // Cobrar depois guarda a forma que o cliente disse (#78); a nota so
      // fica quando a loja registra troco.
      patch(
        channel === "retirada"
          ? { method: null, editing: true }
          : { mode: "depois", editing: true, ...(np.counterChangeLimit > 0 ? {} : { cashCents: null }) },
      );
      return;
    }
    if (entrega) {
      const cash = id === "dinheiro";
      patch({ method: id, cashCents: null, cardKind: null, editing: cash });
      if (cash) np.act.focus("#np-cash-first");
      return;
    }
    if (channel === "retirada") {
      const askChange = id === "dinheiro" && np.counterChangeLimit > 0;
      patch({ method: id, cashCents: null, cardKind: null, editing: askChange });
      if (askChange) np.act.focus("#np-cash-first");
      return;
    }
    if (channel === "balcao" && !created) patch({ mode: "agora" });
    patch({ method: id, cashCents: null, cardKind: null, editing: id === "dinheiro" || id === "cartao" });
    if (id === "dinheiro") np.act.focus("#np-cash-first");
    else if (id === "cartao") np.act.focus("#np-card-first");
  };
  return (
    <section className="np-pay npk-pay">
      {created
        ? head("novoPedido.pay.receiveTitle", "novoPedido.pay.receiveSub")
        : entrega
          ? head("novoPedido.pay.pickupTitle", "novoPedido.pay.required", !pay.method)
          : channel === "retirada"
            ? head("novoPedido.pay.pickupTitle", "novoPedido.pay.pickupSub")
            : head("novoPedido.pay.chargeTitle", "novoPedido.pay.chargeSub")}
      <div
        className="np-payopts"
        role="radiogroup"
        aria-label={created ? t("novoPedido.pay.groupReceive") : t("novoPedido.pay.group")}
        style={{ ["--n" as string]: String(options.length) }}
        onKeyDown={(event) => roveKeys(event, 1)}
      >
        {options.map((option, index) => {
          const Icon = option.icon;
          return (
            <button
              type="button"
              key={option.id}
              className="np-payopt"
              id={index === 0 ? "np-pay-first" : undefined}
              data-rv=""
              tabIndex={index === active ? 0 : -1}
              role="radio"
              aria-checked={selected === option.id}
              disabled={locked}
              onClick={() => pick(option.id)}
            >
              <Icon size={18} aria-hidden="true" />
              {t(`novoPedido.pay.${option.key}`)}
            </button>
          );
        })}
      </div>
      {sayLine ? (
        <p className="np-help npk-paytx" id="np-pay-text" title={sayLine}>
          {sayLine}
        </p>
      ) : null}
      {entrega && pay.method === "dinheiro" ? <CashChips change /> : null}
      {charging && pay.method === "dinheiro" ? <CashChips /> : null}
      {charging && pay.method === "cartao" ? <CardKind /> : null}
      {channel === "retirada" && !created && pay.method === "dinheiro" && np.counterChangeLimit > 0 ? (
        <CashChips change limit={np.counterChangeLimit} />
      ) : null}
      {channel === "balcao" && !created && pay.mode === "depois" ? <LaterMethod frozen={frozen} /> : null}
      {channel === "retirada" && !created && !pay.method ? <p className="np-help">{t("novoPedido.pay.pickupLater")}</p> : null}
      {np.change > 0 ? (
        // Decisao 8: o troco e "devolver R$ x" em negrito na linha do dinheiro.
        <p className="npk-give" id="np-change">
          <span>{entrega ? t("novoPedido.pay.takeBack") : t("novoPedido.pay.giveBack")}</span>
          <b>
            <Money text={np.money(np.change)} />
          </b>
        </p>
      ) : null}
      {np.cashClosed && charging ? <WalletHint novo /> : null}
      {np.ui.walletAsk ? <WalletAsk /> : null}
    </section>
  );
}
