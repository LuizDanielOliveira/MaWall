import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Check,
  ChevronUp,
  Clock,
  CreditCard,
  FileText,
  Lock,
  Minus,
  MoreHorizontal,
  Plus,
  QrCode,
  RotateCcw,
  ShoppingBag,
  Trash2,
  Undo2,
  User,
  Loader2,
  SlidersHorizontal,
  Ticket,
  UtensilsCrossed,
} from "lucide-react";
import { useNp, type Np } from "../np-context";
import { useBox } from "../hooks/use-box";
import { payText, feeLabel } from "./pay-text";
import { markPriceBelow, type PriceBelowCache } from "./price-below";
import type { Line, PayMethod } from "../model/draft";
import {
  MAX_NAME,
  isFrozen,
  sentKeys,
} from "../model/draft";
import {
  itemCount,
  itemsTotal,
  onlyDigits,
  pickupWhoDone,
  receivedChips,
  noteLimit,
  PHONE_MIN_SEND,
} from "../model/rules";
import { adjustCount } from "../model/adjust";
import { addressOf, clientDone, deliveryFee, noteSize, quoteReady, arrivalAt } from "../model/entrega";
import { changeSuggestions } from "../../../components/orders/payment-choice";
import { formatNumber, formatTime, parseMoneyInput } from "../../../ui/formatters";
import { formatPhone, looksLikePhone, normalizePhone, splitNamePaste, splitPhoneInput } from "../model/phone";
import { useCustomerSuggestions } from "../../../components/orders/use-customer-suggestions";
import { FitStreet, Money, PopFrame } from "./bits";
import { phoneBackspace } from "./phone-keys";
import { roveKeys } from "./rove";
import { nudge, swallowed } from "./nudge";
import { eventTime } from "../hooks/gesture-time";
import { HeldRow, HeldUndo } from "./Montando";

/*
 * A SACOLA: quem, itens, observacao, pagamento, totais e o botao. E a previa
 * da comanda: nome e escolhas inteiros (ate 2 linhas, sem reticencia, A4).
 * Linhas que nao cabem saem de cima ("N acima · ver todos" abre o Conferir,
 * onde da para mexer em tudo, N2). Nunca rolagem.
 * Comentario sem acento (catraca de i18n).
 */

/** A sacola e a previa da comanda: pelo menos tantas linhas a vista (A4, M2). */
const LINES_MIN = 4;

export function Sacola({ noFoot = false }: { noFoot?: boolean }) {
  const np = useNp();
  const { t, ui, draft } = np;
  const ref = useRef<HTMLDivElement | null>(null);
  const box = useBox(ref);
  const [hidden, setHidden] = useState(0);
  // Linhas cujo nome passaria de 2 linhas com o valor ao lado (A4): decidido
  // por linha, nome e largura, antes da conta do "N acima".
  const priceBelow = useRef<PriceBelowCache>(new Map());
  // A SACOLA CABE INTEIRA, sem cortar e sem rolar (M2; 1280 x 640, achado do
  // portao). Faltando altura, cede um por vez, nesta ordem: as linhas de cima
  // ("N acima"), a forma de pagar (vira uma linha), o desenho da sacola vazia
  // e, por ultimo, o botao da observacao (quando a forma inteira e obrigatoria,
  // como o dinheiro sem valor). Volta na ordem inversa e so o que, medido,
  // cabe: a decisao nunca oscila. `payFocus` = o operador esta mexendo na
  // forma (inteira enquanto isso); `fullPay`, `emptyNeed` e `extrasNeed` = as
  // alturas de quem cedeu, para saber se ele cabe de volta.
  const [payTight, setPayTight] = useState(false);
  const [payFocus, setPayFocus] = useState(false);
  const [emptyOff, setEmptyOff] = useState(false);
  const [extrasOff, setExtrasOff] = useState(false);
  const fullPay = useRef(0);
  const emptyNeed = useRef(0);
  const extrasNeed = useRef(0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const kids = [...element.children].filter((kid): kid is HTMLElement => kid.hasAttribute("data-line"));
    kids.forEach((kid) => kid.removeAttribute("data-off"));
    markPriceBelow(kids, priceBelow.current, `${Math.round(box.w)}|${np.mode}`);
    const outer = (kid: HTMLElement) => {
      const style = getComputedStyle(kid);
      return kid.offsetHeight + (Number.parseFloat(style.marginTop) || 0) + (Number.parseFloat(style.marginBottom) || 0);
    };
    const limit = element.clientHeight;
    let sum = kids.reduce((total, kid) => total + outer(kid), 0);
    let off = 0;
    // Esconde de cima para baixo, nunca a linha com problema nem a ultima.
    if (sum > limit + 0.5) {
      for (const kid of kids.slice(0, -1)) {
        if (sum <= limit + 0.5) break;
        if (kid.hasAttribute("data-bad")) continue;
        sum -= outer(kid);
        kid.setAttribute("data-off", "");
        off += 1;
      }
    }
    if (off !== hidden) setHidden(off);
    const col = element.parentElement;
    if (!col) return;
    // A forma inteira (".np-pay") ou ja a linha; a observacao aberta (68), a
    // mesa e a entrega nao viram linha, e o que falta da forma a deixa inteira.
    const pay = col.querySelector<HTMLElement>(".np-pay, #np-pay-compact");
    const payFull = Boolean(pay?.matches(".np-pay"));
    // O desenho da sacola vazia tem altura propria (nao estica): medido
    // enquanto aparece, para saber se cabe de volta.
    const empty = element.querySelector<HTMLElement>(".np-cart-empty");
    if (empty) emptyNeed.current = empty.offsetHeight;
    const bare = !kids.length && (Boolean(empty) || emptyOff);
    // Com linhas na sacola nao ha desenho: a lista volta a segurar a altura dela.
    if (emptyOff && kids.length) {
      setEmptyOff(false);
      return;
    }
    const want = Math.min(LINES_MIN, kids.length);
    // O que a lista precisa a vista: as ultimas `want` linhas (4, ou todas
    // quando sao menos, prototipo A4) ou o desenho da sacola vazia inteiro.
    const needed = bare
      ? emptyOff
        ? 0
        : emptyNeed.current
      : kids.slice(kids.length - want).reduce((total, kid) => total + outer(kid), 0);
    const floor = Number.parseFloat(getComputedStyle(element).minHeight) || 0;
    // A coluna estoura (o botao sairia cortado) ou a lista ficaria sem o minimo.
    const spill = col.scrollHeight - col.clientHeight > 0.5;
    const short = bare ? !emptyOff && limit + 0.5 < needed : kids.length - off < want;
    if (spill || short) {
      if (pay && payFull && !payTight && !payFocus) {
        fullPay.current = pay.offsetHeight;
        setPayTight(true);
      } else if (bare && !emptyOff) {
        setEmptyOff(true);
      } else if (spill && !extrasOff) {
        const extras = col.querySelector<HTMLElement>(".np-extras");
        if (extras) {
          extrasNeed.current = extras.offsetHeight + (Number.parseFloat(getComputedStyle(col).rowGap) || 0);
          setExtrasOff(true);
        }
      }
    } else if (extrasOff) {
      if (limit - extrasNeed.current + 0.5 >= Math.max(needed, floor)) setExtrasOff(false);
    } else if (emptyOff) {
      if (limit + 0.5 >= emptyNeed.current) setEmptyOff(false);
    } else if (pay && payTight && !payFull && !payFocus) {
      const extra = Math.max(0, fullPay.current - pay.offsetHeight);
      if (limit - extra + 0.5 >= Math.max(needed, floor)) setPayTight(false);
    }
    // Mede de novo quando muda o pedido, a tela (desfazer, montagem, chip
    // aberto) ou a altura da lista.
  }, [hidden, draft, ui, box.w, box.h, np.otherBrandKeys, np.mode, payTight, payFocus, emptyOff, extrasOff]);

  const count = itemCount(draft.lines);
  const { rows, held, openKey, building, montando } = cartRows(np);
  // O "+N acima" e o "...".
  const tools = (
    <>
      {hidden ? (
        <button
          type="button"
          className="np-more"
          onClick={() => {
            np.act.stashBuild();
            np.setUi({ view: "conferir", tab: "menu", build: null });
          }}
        >
          <ChevronUp size={14} aria-hidden="true" />
          <span className="np-bump" key={hidden}>
            {np.mode === "phone" ? t("novoPedido.cart.aboveShort", { count: hidden }) : t("novoPedido.cart.above", { count: hidden })}
          </span>
        </button>
      ) : null}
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
    </>
  );
  return (
    <>
      {draft.channel === "entrega" ? (
        <QuemPede />
      ) : draft.channel === "mesa" ? (
        <QuemMesa />
      ) : draft.channel === "retirada" && np.mode === "wide" ? (
        <QuemRetira />
      ) : (
        <Who />
      )}
      {ui.cartFull ? <CartFull key={`full${ui.cartFull}`} /> : null}
      <div className="np-carthead">
        <h3 className="np-sec-h">
          {t("novoPedido.cart.items")}
          <small className="np-pill">{count ? t("novoPedido.cart.count", { count }) : t("novoPedido.cart.none")}</small>
          {montando ? (
            <span className="np-ghost-pill" aria-live="polite">
              {t("novoPedido.cart.building", { count: montando })}
            </span>
          ) : null}
        </h3>
        {tools}
      </div>
      <CartNotices />
      <div className="np-lines" ref={ref} data-bare={emptyOff ? "" : undefined}>
        {rows}
        {!draft.lines.length && !held.some((item) => item.key !== openKey) && !ui.removed && !ui.heldUndo && !emptyOff ? (
          <div className="np-cart-empty">
            <ShoppingBag size={28} aria-hidden="true" />
            {building ? t("novoPedido.cart.emptyBuild") : t("novoPedido.cart.emptyStart")}
          </div>
        ) : null}
      </div>
      {/* A observacao aberta (o Falta da nota leva ate ela) nunca some. */}
      {extrasOff && !ui.noteOpen ? null : <Extras />}
      {/* `display: contents`: so para saber quando o operador esta mexendo na
          forma (ela fica inteira); a linha compacta nao conta (M2). */}
      <div
        className="np-paywrap"
        onFocus={(event) => {
          if (!(event.target as Element).closest("#np-pay-compact")) setPayFocus(true);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPayFocus(false);
        }}
      >
        <Pay tight={payTight && !payFocus} onExpand={() => setPayFocus(true)} />
      </div>
      <Totals />
      {noFoot ? null : (
        <div className="np-foot">
          <PayStatus />
          {draft.submit.state === "payfail" || draft.submit.state === "payunknown" ? null : (
            <>
              <Falta />
              <Primary />
            </>
          )}
        </div>
      )}
    </>
  );
}

/**
 * As linhas da comanda em ordem: cada linha (com o Desfazer da que saiu no
 * lugar dela) e, depois, as montagens guardadas ("Montando"). A guardada que
 * esta aberta agora (retomada) fica no rascunho ate virar linha, mas aparece
 * so como a montagem aberta (nunca duas vezes). Vale para a Sacola e para a
 * Comanda viva.
 */
export function cartRows(np: Np) {
  const { ui, draft } = np;
  // A montagem em curso, mesmo com a aba Sacola por cima (L2-4).
  const building = ui.build && !ui.build.editKey ? ui.build : null;
  const rows: ReactNode[] = [];
  draft.lines.forEach((line, index) => {
    if (ui.removed && ui.removed.index === index) rows.push(<Removed key={`rm${ui.removed.line.key}`} id="np-undo-line" />);
    rows.push(<LineRow key={line.key} line={line} />);
  });
  if (ui.removed && ui.removed.index >= draft.lines.length) {
    rows.push(<Removed key={`rm${ui.removed.line.key}`} id="np-undo-line" />);
  }
  const held = draft.held ?? [];
  const openKey = building?.holdKey;
  held.forEach((item, index) => {
    if (ui.heldUndo && ui.heldUndo.index === index) rows.push(<HeldUndo key={`hu${ui.heldUndo.at}`} />);
    if (item.key !== openKey) rows.push(<HeldRow key={`h${item.key}`} held={item} />);
  });
  if (ui.heldUndo && ui.heldUndo.index >= held.length) rows.push(<HeldUndo key={`hu${ui.heldUndo.at}`} />);
  // Itens em montagem (a quantidade de cada uma, como o "montando" de hoje).
  const montando = (building ? building.qty : 0) + held.reduce((sum, item) => sum + (item.key === openKey ? 0 : item.qty), 0);
  return { rows, held, openKey, building, montando };
}

/** A 51a linha nao entrou (o servidor recusa acima de 50). */
export function CartFull() {
  const np = useNp();
  return (
    <p className="np-msg" data-tone="warn" role="status" id="np-cartfull">
      <AlertTriangle size={16} aria-hidden="true" />
      <span>{np.t("novoPedido.catalog.warnFull")}</span>
    </p>
  );
}

/**
 * Os avisos no topo das linhas: preco que mudou ou item que acabou desde que
 * o rascunho foi guardado, o Desfazer da troca de marca (ou do esvaziar) e
 * os itens de outra marca.
 */
export function CartNotices() {
  const np = useNp();
  const { t, ui, draft } = np;
  const conflict = np.otherBrandKeys.size;
  const brand = np.brandName(draft.brandId);
  return (
    <>
      {ui.recheck ? (
        <div className="np-box" data-tone="warn">
          <p className="np-msg">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {[
                ui.recheck.price ? t("novoPedido.cart.recheckPrice", { count: ui.recheck.price }) : "",
                ui.recheck.gone ? t("novoPedido.cart.recheckGone", { count: ui.recheck.gone }) : "",
              ]
                .filter(Boolean)
                .join(" ")}
            </span>
          </p>
        </div>
      ) : null}
      {ui.brandUndo ? (
        <div className="np-removed" key={`bu${ui.brandUndo.at}`}>
          <span>
            {t(
              ui.brandUndo.reason === "empty"
                ? "novoPedido.cart.emptied"
                : ui.brandUndo.reason === "conflict"
                  ? "novoPedido.brand.conflictRemoved"
                  : "novoPedido.brand.removed",
              { count: ui.brandUndo.count },
            )}
          </span>
          <button type="button" id="np-undo-brand" className="np-link" onClick={np.act.undoBrand}>
            <Undo2 size={16} aria-hidden="true" />
            {t("novoPedido.cart.undo")}
          </button>
          <i className="np-fuse" aria-hidden="true" />
        </div>
      ) : null}
      {conflict && !isFrozen(draft) ? (
        <div className="np-box np-brandbox" data-tone="warn">
          <p className="np-msg">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{t("novoPedido.brand.conflict", { count: conflict, brand })}</span>
          </p>
          <button type="button" id="np-brandfix" className="np-btn" data-v="ghost" onClick={np.act.removeOtherBrand}>
            {conflict === 1 ? t("novoPedido.brand.fixOne") : t("novoPedido.brand.fixMany", { count: conflict })}
          </button>
        </div>
      ) : null}
    </>
  );
}

export function Removed({ id }: { id: string }) {
  const np = useNp();
  const removed = np.ui.removed;
  if (!removed) return null;
  return (
    <div className="np-removed" data-line="">
      <span>{np.t("novoPedido.cart.removed", { name: removed.line.name })}</span>
      <button type="button" id={id} className="np-link" onClick={np.act.undoRemove}>
        <Undo2 size={16} aria-hidden="true" />
        {np.t("novoPedido.cart.undo")}
      </button>
      <i className="np-fuse" aria-hidden="true" />
    </div>
  );
}

/**
 * Uma linha: a quantidade (coluna fixa de 116 px: "2x" fechado no meio, o -
 * em 0-44 e o + em 72-116), o nome e as escolhas inteiros e o valor. Mouse:
 * passar por cima abre e o -/+ vale no 1o clique. Toque: o 1o toque na coluna
 * so abre. Teclado: o foco abre. O meio e o numero e nunca muda a quantidade.
 */
export function LineRow({ line, conferir = false }: { line: Line; conferir?: boolean }) {
  const np = useNp();
  const { t, ui, draft } = np;
  const open = ui.qtyKey === line.key;
  // Mesa: a linha que ja entrou no rascunho da mesa (ou ja foi para a cozinha
  // pelo envio de outra pessoa) nao muda mais por aqui e nunca pede conserto.
  const launched = draft.channel === "mesa" && Boolean(draft.table?.progress.launched?.includes(line.key));
  const sent = launched || (draft.channel === "mesa" && Boolean(draft.table?.progress.sent.includes(line.key)));
  // O envio (PATCH /send) ficou sem resposta: todas as linhas ja estavam no
  // rascunho e nenhuma em duvida, entao a cozinha pode ja ter o pedido. Ou a
  // mesa virou (o rascunho velho pode ter ido ou caido). Item sem resposta nao
  // conta: o envio ainda nao saiu.
  const onDraft = sentKeys(draft);
  const allIn = draft.channel === "mesa" && draft.lines.every((item) => onDraft.has(item.key));
  const unsure =
    (draft.submit.state === "unknown" && allIn && !draft.table?.progress.doubt) || np.mesa.turn.kind !== "ok";
  const locked = isFrozen(draft) || sent;
  const bad = sent ? null : line.bad ?? null;
  const outBrand = np.otherBrandKeys.has(line.key);
  const tick = ui.tick?.key === line.key ? ui.tick : null;
  const total = np.money(line.unitCents * line.qty);
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest(".np-fixacts")) return;
    if (locked) return;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      np.act.incLine(line.key, 1);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      np.act.incLine(line.key, -1);
    } else if (event.key === "Delete") {
      event.preventDefault();
      np.act.removeLine(line.key);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      np.setUi({ qtyKey: null });
      // O foco volta ao chip (o -/+ voltam a esconder).
      np.act.focus(`[data-k="${line.key}"] .np-qbtn`);
    }
  };
  const fresh = ui.fresh?.key === line.key ? ui.fresh.n : 0;
  const details = (
    <>
      {line.rule ? <span className="np-ch np-rule">{t("novoPedido.cart.pizzaRule")}</span> : null}
      {line.note ? (
        np.itemNotes || draft.channel === "mesa" ? (
          <span className="np-ch">{t("novoPedido.cart.itemNote", { note: line.note })}</span>
        ) : (
          <span className="np-ch np-bad">{t("novoPedido.cart.itemNoteNotSent", { note: line.note })}</span>
        )
      ) : null}
      {launched ? (
        <span className="np-ch np-sentline" data-done="">
          <Check size={14} aria-hidden="true" />
          {t("novoPedido.mesa.lineLaunched")}
        </span>
      ) : sent ? (
        // No rascunho da mesa, ainda NAO foi para a cozinha nem para a conta
        // (isso so acontece no envio): tom neutro, sem o "pronto". Com o
        // envio sem resposta (pode ja estar na cozinha) ou a mesa virada (o
        // rascunho velho pode ter ido ou caido), a linha nao afirma onde esta
        // (B7): "a confirmar".
        <span className="np-ch np-sentline" data-unsure={unsure ? "" : undefined}>
          <Clock size={14} aria-hidden="true" />
          {t(unsure ? "novoPedido.mesa.lineUnsure" : "novoPedido.mesa.lineSent")}
        </span>
      ) : null}
      {outBrand ? <span className="np-ch np-bad">{t("novoPedido.brand.line", { brand: np.brandName(draft.brandId) })}</span> : null}
      {bad ? (
        <span className="np-ch np-why">
          <AlertTriangle size={14} aria-hidden="true" />
          {bad.kind === "price"
            ? t("novoPedido.cart.priceChanged", { from: np.money(line.unitCents), to: np.money(bad.toCents ?? line.unitCents) })
            : bad.kind === "soldout"
              ? t("novoPedido.cart.soldout")
              : t("novoPedido.cart.refused")}
        </span>
      ) : null}
    </>
  );
  const fixes = bad ? (
    <span className="np-fixacts" role="group" aria-label={t("novoPedido.cart.fixGroup")}>
      {bad.kind === "price" ? (
        <button type="button" className="np-link np-fix" onClick={() => np.act.acceptPrice(line.key)}>
          {t("novoPedido.cart.fixAccept")}
        </button>
      ) : (
        <>
          <button type="button" className="np-link np-fix" onClick={() => np.act.removeLine(line.key)}>
            {t("novoPedido.cart.fixRemove")}
          </button>
          <button type="button" className="np-link" onClick={() => np.act.swapLine(line.key)}>
            {t("novoPedido.cart.fixSwap")}
          </button>
        </>
      )}
    </span>
  ) : null;
  const editLabel = [t("novoPedido.cart.edit", { name: `${line.qty}× ${line.name}` }), line.summary, total].filter(Boolean).join(", ");
  if (np.desenhoNovo) {
    // Comanda viva (>= 1280 px, prototipo aprovado): o "- qtd +" SEMPRE a
    // vista (no 1 o - vira a lixeira), o nome, as escolhas e o "Alterar"; o
    // valor na coluna da direita. Travada (na mesa, congelada) ou com
    // problema: so o "2x", sem o -/+.
    const editable = !locked && Boolean(line.summary || line.note);
    return (
      <div
        className={`np-line npk-ln${bad ? " has-fix" : ""}`}
        data-line=""
        data-k={line.key}
        data-bad={bad || outBrand ? "" : undefined}
        data-ch={line.summary ? "" : undefined}
        onKeyDown={onKey}
      >
        {fresh ? <i className="np-glow" key={`g${fresh}`} aria-hidden="true" /> : null}
        {locked || bad ? (
          <span className="npk-st" data-ro="">
            <span className="np-qty" aria-hidden="true">
              {line.qty}
              <i className="np-mul">×</i>
            </span>
          </span>
        ) : (
          <span className="npk-st" role="group" aria-label={t("novoPedido.cart.qtyGroup", { name: line.name, count: line.qty })}>
            <button
              type="button"
              className="np-qm npk-sb"
              data-v={line.qty === 1 ? "danger" : undefined}
              aria-label={line.qty === 1 ? t("novoPedido.cart.remove", { name: line.name }) : t("novoPedido.cart.less", { name: line.name })}
              onClick={() => np.act.incLine(line.key, -1)}
            >
              {line.qty === 1 ? <Trash2 size={16} aria-hidden="true" /> : <Minus size={16} aria-hidden="true" />}
            </button>
            <b className="np-qty npk-q" aria-hidden="true">
              <span className={tick ? `np-${tick.dir}` : undefined} key={`n${line.qty}`}>
                {line.qty}
              </span>
            </b>
            <button type="button" className="np-qp npk-sb" aria-label={t("novoPedido.cart.more", { name: line.name })} onClick={() => np.act.incLine(line.key, 1)}>
              <Plus size={16} aria-hidden="true" />
            </button>
          </span>
        )}
        <button type="button" className="np-line-main npk-main" aria-label={editLabel} onClick={() => !locked && np.act.editLine(line.key, conferir)}>
          <span className="np-nm">{line.name}</span>
          {line.summary ? <span className="np-ch">{line.summary}</span> : null}
          {details}
          {editable ? (
            <span className="npk-ed" aria-hidden="true">
              {t("novoPedido.cart.alter")}
            </span>
          ) : null}
        </button>
        <span className="npk-v">{total}</span>
        {fixes}
      </div>
    );
  }
  return (
    <div
      className={`np-line${bad ? " has-fix" : ""}`}
      data-line=""
      data-k={line.key}
      data-bad={bad || outBrand ? "" : undefined}
      data-qty={open ? "" : undefined}
      data-ch={line.summary ? "" : undefined}
      onKeyDown={onKey}
    >
      {fresh ? <i className="np-glow" key={`g${fresh}`} aria-hidden="true" /> : null}
      <span className={`np-qbox${locked || bad ? " np-ro" : ""}`}>
        {locked || bad ? (
          <span className="np-qty" aria-hidden="true">
            {line.qty}
            <i className="np-mul">×</i>
          </span>
        ) : (
          <>
            <button
              type="button"
              className="np-qbtn"
              aria-label={t("novoPedido.cart.qty", { name: line.name, count: line.qty })}
              aria-expanded={open}
              onClick={() => {
                np.setUi({ qtyKey: open ? null : line.key });
                // Aberto pelo teclado (ou toque), o foco vai ao "+": Enter de novo soma um (57).
                if (!open) np.act.focus(`[data-k="${line.key}"] .np-qp`);
              }}
            >
              <span className="np-qty">
                <span className={tick ? `np-${tick.dir}` : undefined} key={`n${line.qty}`}>
                  {line.qty}
                  <i className="np-mul">×</i>
                </span>
              </span>
            </button>
            <button
              type="button"
              className="np-qm"
              data-v={line.qty === 1 ? "danger" : undefined}
              aria-label={line.qty === 1 ? t("novoPedido.cart.remove", { name: line.name }) : t("novoPedido.cart.less", { name: line.name })}
              onClick={() => np.act.incLine(line.key, -1)}
            >
              {line.qty === 1 ? <Trash2 size={16} aria-hidden="true" /> : <Minus size={16} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="np-qp"
              aria-label={t("novoPedido.cart.more", { name: line.name })}
              onClick={() => np.act.incLine(line.key, 1)}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </>
        )}
      </span>
      <button type="button" className="np-line-main" aria-label={editLabel} onClick={() => !locked && np.act.editLine(line.key, conferir)}>
        <span className="np-r1">
          <span className="np-pr">{total}</span>
          <span className="np-nm">{line.name}</span>
        </span>
        {line.summary ? (
          <span className="np-ch">
            <span className="np-pr np-pr-ch">{total}</span>
            {line.summary}
          </span>
        ) : null}
        {details}
      </button>
      {fixes}
    </div>
  );
}

export function CartMenu() {
  const np = useNp();
  const { t, ui, draft } = np;
  const pop = ui.pop?.id === "cart" ? ui.pop : null;
  const confirm = pop && "confirm" in pop ? pop.confirm : undefined;
  // Esvaziar so tira o que ainda nao esta no servidor (a linha ja no rascunho
  // da mesa fica): a pergunta conta so o que sai (B8).
  const kept = sentKeys(draft);
  const count = itemCount(draft.lines.filter((line) => !kept.has(line.key)));
  // Mesa: itens deste pedido no rascunho VIVO da mesa travam o descarte. A mesa
  // que virou (sessao velha fechada ou cancelada) nao tem rascunho vivo (B2).
  const mesaTurned = draft.channel === "mesa" && np.mesa.turn.kind === "turned";
  const onServer = draft.channel === "mesa" && !mesaTurned ? draft.table?.progress.sent.length ?? 0 : 0;
  let body;
  if (confirm === "empty") {
    body = (
      <div className="np-pop-confirm">
        <p>{t("novoPedido.cart.emptyConfirm", { count })}</p>
        <div className="np-acts">
          <button type="button" className="np-btn" data-v="danger" onClick={np.act.emptyCart}>
            {t("novoPedido.cart.emptyDo")}
          </button>
          <button type="button" className="np-btn" data-v="ghost" data-autofocus="" onClick={np.act.closePop}>
            {t("novoPedido.cart.keep")}
          </button>
        </div>
      </div>
    );
  } else if (confirm === "discard") {
    // Mesa com passo no servidor: o que fica la (mesa aberta, conta reaberta,
    // rascunho de pedido vazio) e dito antes; "Manter" e o foco (30/57).
    const mesa = draft.channel === "mesa" && !mesaTurned ? draft.table : null;
    const stays = mesa
      ? mesa.progress.opened
        ? "discardMesaOpened"
        : mesa.progress.resumed
          ? "discardMesaResumed"
          : mesa.progress.orderId
            ? "discardMesaDraft"
            : null
      : null;
    body = (
      <div className="np-pop-confirm">
        <p>{t("novoPedido.cart.discardConfirm")}</p>
        <p className="np-pop-hint">{stays ? t(`novoPedido.mesa.${stays}`, { code: mesa?.code ?? "" }) : t("novoPedido.cart.discardHint")}</p>
        <div className="np-acts">
          <button type="button" className="np-btn" data-v="danger" onClick={np.act.discard}>
            {t("novoPedido.cart.discardDo")}
          </button>
          <button type="button" className="np-btn" data-v="ghost" data-autofocus="" onClick={np.act.closePop}>
            {t("novoPedido.cart.keep")}
          </button>
        </div>
      </div>
    );
  } else if (draft.created) {
    body = <p className="np-pop-hint">{t("novoPedido.cart.createdHint")}</p>;
  } else if (isFrozen(draft)) {
    body = <p className="np-pop-hint">{t("novoPedido.cart.frozenHint")}</p>;
  } else {
    body = (
      <>
        <button
          type="button"
          className="np-pop-item"
          role="menuitem"
          data-autofocus=""
          aria-disabled={draft.lines.length ? undefined : "true"}
          onClick={() => draft.lines.length && np.setUi({ view: "conferir", pop: null, popAnchor: null, build: null })}
        >
          <FileText size={18} aria-hidden="true" />
          {t("novoPedido.cart.conferir")}
        </button>
        <button
          type="button"
          className="np-pop-item"
          role="menuitem"
          aria-disabled={count ? undefined : "true"}
          onClick={() => count && np.setUi({ pop: { id: "cart", confirm: "empty" } })}
        >
          <Trash2 size={18} aria-hidden="true" />
          {t("novoPedido.cart.empty")}
        </button>
        {onServer ? (
          // Itens ja no rascunho da mesa: descartar daqui os deixaria orfaos na
          // comanda. O caminho e lancar (ou o Salao tira) (32).
          <p className="np-pop-hint" id="np-nodiscard">
            {t("novoPedido.mesa.cantDiscard", { count: onServer, code: draft.table?.code ?? "" })}
          </p>
        ) : (
          <button
            type="button"
            className="np-pop-item"
            role="menuitem"
            data-tone="danger"
            onClick={() => np.setUi({ pop: { id: "cart", confirm: "discard" } })}
          >
            <Trash2 size={18} aria-hidden="true" />
            {t("novoPedido.cart.discard")}
          </button>
        )}
        <p className="np-pop-hint">{t("novoPedido.cart.menuHint")}</p>
      </>
    );
  }
  return (
    <PopFrame label={t("novoPedido.cart.menu")} focusKey={confirm ?? "menu"}>
      {body}
    </PopFrame>
  );
}

/* -------------------------------- quem ---------------------------------- */

/**
 * Entrega: o resumo de quem pede (M2: mora so aqui). Toque volta ao passo 1.
 * "Ana Beatriz Campos · (15) 99734-1208" / "Estr. do Ipatinga, 4200 · 12,4 km
 * · R$ 12,00": a rua encolhe sem perder o numero (R5).
 */
export function QuemPede() {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  const place = address.place;
  const quote = quoteReady(address);
  const name = draft.customer.name.trim();
  const phone = onlyDigits(draft.customer.phone).length >= PHONE_MIN_SEND ? formatPhone(draft.customer.phone) : "";
  const done = clientDone(draft);
  // Comanda viva: vazio, "Cliente e endereco" (o nome da folha que o F2 abre).
  const empty = np.desenhoNovo ? t("novoPedido.sheet.client") : t("novoPedido.entrega.whoTitle");
  const title = name ? (phone ? `${name} · ${phone}` : name) : phone || empty;
  let street = "";
  let tail = "";
  if (place) {
    if (place.whole) {
      const parts = place.label.split(" · ")[0].split(", ");
      street = parts[0] ?? "";
      tail = parts[1] ? `, ${parts[1]}` : "";
    } else {
      street = place.street;
      tail = address.noNumber ? ", S/N" : address.number.trim() ? `, ${address.number.trim()}` : "";
    }
    if (address.complement.trim()) tail += ` · ${address.complement.trim()}`;
    if (quote && quote.km != null) {
      const km = t("novoPedido.entrega.km", { km: formatNumber(quote.km, { maximumFractionDigits: 1 }) });
      tail += ` · ${km} · ${quote.out ? t("novoPedido.entrega.outShort") : np.money(quote.feeCents ?? 0)}`;
    }
  }
  return (
    <button
      type="button"
      className="np-who-sum"
      id="np-who-sum"
      data-done={done ? "" : undefined}
      data-missing={name || place ? undefined : ""}
      onClick={np.act.goClient}
      aria-label={t("novoPedido.entrega.whoAria", { who: [title, place ? `${street}${tail}` : ""].filter(Boolean).join(", ") })}
    >
      {done ? <Check size={18} aria-hidden="true" className="np-ok" /> : <User size={18} aria-hidden="true" />}
      <span className="np-tx">
        <b>{title}</b>
        {place ? (
          <small className="np-addrline">
            <FitStreet street={street} tail={tail} />
          </small>
        ) : (
          <small>{name ? t("novoPedido.entrega.whoNoAddress") : t("novoPedido.entrega.whoHint")}</small>
        )}
      </span>
      {np.desenhoNovo ? (
        name || place ? (
          <span className="np-lnk np-who-trocar" aria-hidden="true">
            {t("novoPedido.entrega.change")}
          </span>
        ) : (
          <kbd className="npk-kbd" aria-hidden="true">
            {t("novoPedido.sheet.f2")}
          </kbd>
        )
      ) : null}
    </button>
  );
}

/**
 * Mesa: a escolhida e o estado dela, so na sacola (M2). Toque volta ao passo 1.
 * O valor da conta NAO mora aqui: ele fica no cartao da mesa (passo 1) e nos
 * totais (a sacola so diz as pessoas, como no prototipo). O cabecalho nunca
 * contradiz o cartao: trava, rascunho alheio, mesa que mudou, cobranca viva e
 * mesa fora da lista tem texto e icone proprios.
 */
export function QuemMesa() {
  const np = useNp();
  const { t, draft, mesa } = np;
  const chosen = draft.table;
  const view = mesa.view;
  const blocked = Boolean(chosen && mesa.locked && !chosen.reopen && !chosen.progress.resumed);
  const free = Boolean(chosen && view && !view.sessionId && !chosen.progress.sessionId);
  const loading = Boolean(chosen && !view && mesa.tablesState !== "ready");
  const offList = Boolean(chosen && !view && !loading);
  const turned = mesa.turn.kind !== "ok";
  // Conta pedida (travada ou liberada pela filial) fica ambar, como o ladrilho
  // e o cartao da mesa (revisao da Mesa, 67).
  const bill = Boolean(chosen && view?.requested && !chosen.progress.resumed);
  const title = !chosen
    ? t("novoPedido.mesa.pick")
    : view && !np.desenhoNovo
      ? t("novoPedido.mesa.head", { code: chosen.code, status: t(`novoPedido.mesa.tone.${view.tone}`) })
      : t("novoPedido.mesa.code", { code: chosen.code });
  let sub: string;
  if (!chosen) sub = t("novoPedido.mesa.pickSub");
  else if (loading) sub = t("novoPedido.mesa.reading");
  else if (offList) sub = t("novoPedido.mesa.sumOffList");
  else if (turned) sub = t("novoPedido.mesa.sumTurned");
  else if (mesa.charge) sub = t("novoPedido.mesa.sumCharge");
  else if (blocked) sub = mesa.canReopen ? t("novoPedido.mesa.sumBlocked") : t("novoPedido.mesa.sumBlockedAsk");
  else if (mesa.foreignCount) sub = t("novoPedido.mesa.sumForeign", { count: mesa.foreignUnits ?? mesa.foreignCount });
  else if (bill) sub = chosen.reopen ? t("novoPedido.mesa.sumReopen") : t("novoPedido.mesa.sumAfter");
  else if (free) sub = t("novoPedido.mesa.sumFree", { count: chosen.people });
  else sub = view?.people ? t("novoPedido.mesa.peopleCount", { count: view.people }) : t("novoPedido.mesa.pickSub");
  const warn = blocked || bill || offList || turned || Boolean(mesa.charge) || Boolean(mesa.foreignCount);
  const ok = Boolean(chosen && view && !warn);
  return (
    <button
      type="button"
      className="np-who-sum"
      id="np-who-sum"
      data-done={ok ? "" : undefined}
      data-missing={chosen ? undefined : ""}
      data-warn={chosen && warn ? "" : undefined}
      onClick={np.act.goClient}
      aria-label={t(mesa.started ? "novoPedido.mesa.whoAriaSeen" : "novoPedido.mesa.whoAria", {
        who: [title, sub].filter(Boolean).join(", "),
      })}
    >
      {np.desenhoNovo && chosen ? (
        <b className="npk-code" aria-hidden="true">
          {chosen.code}
        </b>
      ) : blocked || mesa.charge ? (
        <Lock size={18} aria-hidden="true" />
      ) : chosen && warn ? (
        <AlertTriangle size={18} aria-hidden="true" />
      ) : ok ? (
        <Check size={18} aria-hidden="true" className="np-ok" />
      ) : (
        <UtensilsCrossed size={18} aria-hidden="true" />
      )}
      <span className="np-tx">
        <b>{title}</b>
        <small>{sub}</small>
      </span>
      {/* Quadro (prototipo v4): na tela larga a mesa troca daqui (a barra de passos sai). */}
      {np.desenhoNovo && chosen ? (
        <span className="np-lnk np-who-trocar" aria-hidden="true">
          {mesa.started ? t("novoPedido.mesa.seeTable") : t("novoPedido.entrega.change")}
        </span>
      ) : np.desenhoNovo ? (
        <kbd className="npk-kbd" aria-hidden="true">
          {t("novoPedido.sheet.f2")}
        </kbd>
      ) : null}
    </button>
  );
}

/**
 * Retirada no modo largo (prototipo aprovado): o passo 1 "Para quem" na
 * coluna de trabalho. Telefone ou nome; os clientes salvos aparecem ao
 * digitar (o "Retiraram ha pouco" espera a S6).
 */
export function PickupStep() {
  // A dica "Um dos dois basta" mora no `Who` (no lugar da lista de clientes
  // salvos, como no prototipo): aqui ela saia de novo, logo abaixo (B8).
  return (
    <div className="np-s1 np-s1-one np-client np-pickup">
      <div className="np-s1-form">
        <Who step />
      </div>
    </div>
  );
}

/** Retirada no modo largo: o resumo de quem retira (o passo 1 e o lugar de editar). */
function QuemRetira() {
  const np = useNp();
  const { t, draft } = np;
  const name = draft.customer.name.trim();
  const phone = onlyDigits(draft.customer.phone).length >= PHONE_MIN_SEND ? formatPhone(draft.customer.phone) : "";
  const done = pickupWhoDone(draft);
  // Vazio, "Quem retira" (como o "Quem pede" da entrega): "Para quem · nome ou
  // telefone" ja e o passo 1, ao lado (B8: a frase saia 3 vezes).
  const title = name ? (phone ? `${name} · ${phone}` : name) : phone || t("novoPedido.who.pickupTitle");
  return (
    <button
      type="button"
      className="np-who-sum"
      id="np-who-sum"
      data-done={done ? "" : undefined}
      data-missing={done ? undefined : ""}
      onClick={np.act.goClient}
      aria-label={t("novoPedido.who.pickupAria", { who: title })}
    >
      {done ? <Check size={18} aria-hidden="true" className="np-ok" /> : <User size={18} aria-hidden="true" />}
      <span className="np-tx">
        <b>{title}</b>
      </span>
      <span className="np-lnk">{done ? t("novoPedido.entrega.change") : t("novoPedido.entrega.complete")}</span>
    </button>
  );
}

export function Who({ step = false, novo = false }: { step?: boolean; novo?: boolean }) {
  const np = useNp();
  const { t, draft, ui, setUi } = np;
  const channel = draft.channel;
  const name = draft.customer.name;
  const phone = draft.customer.phone;
  const [term, setTerm] = useState("");
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const suggestions = useCustomerSuggestions(np.abilities.customerSuggest ? np.token : "", term).slice(0, 4);
  const showList = suggestions.length > 0 && term && dismissed !== term && !isFrozen(draft);
  const frozen = isFrozen(draft);

  if (channel === "balcao" && !novo && !ui.whoOpen && !name && onlyDigits(phone).length <= 2) {
    return (
      <button
        type="button"
        className="np-btn np-callname"
        data-v="ghost"
        id="np-who-open"
        disabled={frozen}
        onClick={() => {
          setUi({ whoOpen: true });
          np.act.focus("#np-who-name");
        }}
      >
        <User size={18} aria-hidden="true" />
        {t("novoPedido.who.callName")}
        <span className="np-soft">{t("novoPedido.who.optional")}</span>
      </button>
    );
  }

  // O proximo passo depois de dizer quem e: no largo, os itens (a busca, ou
  // o passo 2 da retirada); fora dele (aba Sacola), o botao quando nada
  // falta, ou o que falta (L2-6).
  const onward = () => {
    if (np.mode === "wide") {
      if (step) np.act.toItems();
      else np.act.focus("#np-search");
      return;
    }
    if (np.missing) np.act.goToMissing();
    else np.act.focus(".np-primary");
  };
  const accept = (pick: (typeof suggestions)[number]) => {
    // O telefone completo digitado e de outra pessoa: troca, mas fica e diz (4).
    const typed = onlyDigits(phone);
    const theirs = onlyDigits(pick.phone ?? "");
    const swapped = typed.length >= 10 && theirs !== typed;
    setUi({ phoneSwap: swapped ? formatPhone(typed) : null });
    np.dispatch({ type: "customer", patch: { name: pick.name, phone: theirs, customerId: pick.id } });
    setTerm("");
    if (swapped) np.act.focus("#np-who-phone");
    else onward();
  };
  const listKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!showList) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const down = event.key === "ArrowDown";
      setIndex((current) =>
        current < 0 ? (down ? 0 : suggestions.length - 1) : (current + (down ? 1 : suggestions.length - 1)) % suggestions.length,
      );
    } else if (event.key === "Enter" && index >= 0) {
      // Nada marcado (lista do Nome): o Enter e do campo, nunca aceita sozinho (4).
      event.preventDefault();
      const pick = suggestions[Math.min(index, suggestions.length - 1)];
      if (pick) accept(pick);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(term);
    }
  };
  const done = channel === "retirada" && pickupWhoDone(draft);
  return (
    <section className={`np-who${step ? " np-who-step" : ""}${novo ? " npk-whof" : ""}`} aria-label={t("novoPedido.who.forWhom")}>
      {/* No passo 1 o rotulo e o proprio passo, logo acima (B8); na Comanda viva, o cartao. */}
      {step || novo ? null : (
        <span className="np-lbl">
          {channel === "retirada" ? t("novoPedido.who.forWhomPickup") : t("novoPedido.who.forWhom")}
          {done ? <Check size={14} aria-hidden="true" className="np-ok" /> : null}
        </span>
      )}
      <div className="np-row">
        <input
          id="np-who-name"
          data-autofocus={undefined}
          className="np-input"
          maxLength={MAX_NAME}
          autoComplete="off"
          disabled={frozen}
          placeholder={channel === "balcao" ? t("novoPedido.who.callPlaceholder") : t("novoPedido.who.pickupNamePlaceholder")}
          aria-label={t("novoPedido.who.name")}
          value={name}
          onChange={(event) => {
            const value = event.target.value;
            np.dispatch({ type: "customer", patch: { name: value, customerId: null } });
            // Com o telefone completo, ele e a chave: o Nome nao busca (4).
            setTerm(onlyDigits(phone).length >= 10 ? "" : value);
            setIndex(-1);
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text");
            if (looksLikePhone(text)) {
              event.preventDefault();
              const digits = normalizePhone(text);
              np.dispatch({ type: "customer", patch: { phone: digits } });
              setTerm(digits);
              return;
            }
            // B3: "nome + telefone" colado no Nome separa os dois, como no Telefone.
            const split = splitNamePaste(name, text);
            if (!split) return;
            event.preventDefault();
            np.dispatch({ type: "customer", patch: { name: split.name.slice(0, MAX_NAME), phone: split.phone, customerId: null } });
            setTerm(split.phone);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            listKeys(event);
            if (!event.defaultPrevented && event.key === "Enter") {
              event.preventDefault();
              if (channel === "retirada" && !pickupWhoDone(draft)) np.act.focus("#np-who-phone");
              else onward();
            }
          }}
        />
        {/* Comanda viva: o telefone do balcao fica fora da vista (prototipo) e
            aparece quando um numero chega (colado no Nome). */}
        {novo && channel === "balcao" && !onlyDigits(phone) ? null : (
        <input
          id="np-who-phone"
          data-autofocus={step ? "" : undefined}
          className="np-input"
          inputMode="tel"
          autoComplete="off"
          disabled={frozen}
          placeholder={t("novoPedido.who.phonePlaceholder")}
          aria-label={t("novoPedido.who.phone")}
          value={formatPhone(phone)}
          onPaste={(event) => {
            const pasted = splitPhoneInput(event.clipboardData.getData("text"));
            if (!pasted.letters || pasted.phone.length < PHONE_MIN_SEND) return;
            event.preventDefault();
            const next = normalizePhone(pasted.phone);
            np.dispatch({
              type: "customer",
              patch: { name: `${name}${name && !name.endsWith(" ") ? " " : ""}${pasted.letters}`.trimStart(), phone: next, customerId: null },
            });
            setTerm(next);
            setIndex(0);
          }}
          onChange={(event) => {
            const { phone: digits, letters } = splitPhoneInput(event.target.value);
            if (letters) {
              // M5: letra digitada no Telefone vai para o Nome, sem se perder.
              np.dispatch({ type: "customer", patch: { name: `${name}${name && !name.endsWith(" ") ? " " : ""}${letters}`.trimStart() } });
              np.act.focus("#np-who-name");
              return;
            }
            const next = normalizePhone(digits);
            if (ui.phoneSwap) setUi({ phoneSwap: null });
            np.dispatch({ type: "customer", patch: { phone: next, customerId: null } });
            setTerm(next);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            // B4: Backspace logo depois de "-" ou ") " apaga o digito de antes.
            if (
              phoneBackspace(event, (digits) => {
                const next = normalizePhone(digits);
                np.dispatch({ type: "customer", patch: { phone: next, customerId: null } });
                setTerm(next);
                setIndex(0);
              })
            ) {
              return;
            }
            listKeys(event);
            if (!event.defaultPrevented && event.key === "Enter") {
              event.preventDefault();
              if (channel === "retirada" && !pickupWhoDone(draft)) np.act.focus("#np-who-name");
              else onward();
            }
          }}
        />
        )}
      </div>
      {ui.phoneSwap ? (
        <p className="np-help" data-tone="warn" id="np-phone-swap" role="status">
          {t("novoPedido.entrega.phoneSwapped", { was: ui.phoneSwap })}
        </p>
      ) : null}
      {showList ? (
        <div className="np-sugcard" role="listbox" aria-label={t("novoPedido.who.savedList")}>
          <p className="np-pop-hint">{t("novoPedido.who.saved", { count: suggestions.length })}</p>
          {suggestions.map((pick, position) => (
            <button
              type="button"
              key={pick.id}
              className="np-pop-item"
              role="option"
              aria-selected={position === index}
              data-active={position === index ? "" : undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => accept(pick)}
            >
              <User size={18} aria-hidden="true" />
              <span className="np-tx">
                <b>{pick.name}</b>
                {pick.phone ? <small>{formatPhone(pick.phone)}</small> : null}
              </span>
            </button>
          ))}
        </div>
      ) : step || (novo && channel === "retirada") ? (
        // No passo 1 da retirada (e no cartao da Comanda viva), a dica fica no
        // lugar da lista (prototipo), uma vez so (B8).
        <p className="np-help">{t("novoPedido.who.pickupHelp")}</p>
      ) : null}
    </section>
  );
}

/* ----------------------------- observacao -------------------------------- */

/** A observacao aberta no lugar (contador perto do teto, sem maxLength). */
export function NoteBox() {
  const np = useNp();
  const { t, draft, setUi } = np;
  // Como o servidor conta (uma linha, ponto de codigo) e o que cabe.
  const noteUsed = noteSize(draft.note);
  const noteRoom = noteLimit(draft);
  return (
    <div className="np-note">
      <div className="np-row">
        <label className="np-lbl" htmlFor="np-note">
          {t("novoPedido.extras.noteLabel")}
        </label>
        <button
          type="button"
          className="np-link"
          onClick={() => {
            setUi({ noteOpen: false });
            np.act.focus("#np-note-btn");
          }}
        >
          {t("novoPedido.extras.noteDone")}
        </button>
      </div>
      {/* Sem maxLength: o navegador cortaria a colagem calado. O contador
          diz o espaco que sobra de verdade (na entrega, o que o endereco e
          o motivo deixam na nota da comanda) e o Falta barra acima (A3). */}
      <textarea
        id="np-note"
        aria-describedby={noteUsed > noteRoom - 30 ? "np-note-count" : undefined}
        aria-invalid={noteUsed > noteRoom ? "true" : undefined}
        disabled={isFrozen(draft)}
        placeholder={
          draft.channel === "retirada"
            ? t("novoPedido.extras.noteRetirada")
            : draft.channel === "entrega"
              ? t("novoPedido.extras.noteEntrega")
              : draft.channel === "mesa"
                ? t("novoPedido.extras.noteMesa")
                : t("novoPedido.extras.noteBalcao")
        }
        value={draft.note}
        onChange={(event) => np.dispatch({ type: "note", note: event.target.value })}
      />
      {noteUsed > noteRoom - 30 ? (
        <span className="np-notecount" id="np-note-count" data-over={noteUsed > noteRoom ? "" : undefined}>
          {t("novoPedido.extras.noteCount", { used: noteUsed, max: noteRoom })}
        </span>
      ) : null}
    </div>
  );
}

/**
 * A observacao da entrega so existe com o servidor que a guarda
 * ("delivery-note"); texto ja escrito nunca some (o botao fica e avisa).
 */
export function noteState(np: Np) {
  const { draft } = np;
  const dropped = draft.channel === "entrega" && !np.deliveryNote && Boolean(draft.note.trim());
  const allowed = draft.channel !== "entrega" || np.deliveryNote || dropped;
  return { dropped, allowed };
}

export function Extras() {
  const np = useNp();
  const { t, draft, ui, setUi } = np;
  if (draft.created) return null;
  if (ui.noteOpen) return <NoteBox />;
  if (draft.payment.editing && draft.payment.method === "dinheiro" && np.mode !== "wide") return null;
  const quote = draft.channel === "entrega" ? quoteReady(addressOf(draft)) : null;
  const arrival = quote && !quote.out ? arrivalAt(Date.now(), np.prepMinutes, quote.etaMinutes) : null;
  const when =
    draft.channel === "retirada"
      ? np.prepMinutes
        ? t("novoPedido.extras.readyIn", { minutes: np.prepMinutes })
        : t("novoPedido.extras.readyAsap")
      : draft.channel === "entrega"
        ? arrival
          ? t("novoPedido.extras.arrives", { time: formatTime(arrival) })
          : t("novoPedido.extras.deliverNow")
        : null;
  // Entrega: a observacao livre so existe com o servidor que a guarda
  // ("delivery-note"); antes dele o endereco ocupava a nota inteira. Texto ja
  // escrito nunca some: o botao fica e diz que a observacao nao sai.
  const { dropped, allowed: noteAllowed } = noteState(np);
  return (
    <div className="np-extras">
      {noteAllowed ? (
      <button
        type="button"
        className="np-xbtn"
        id="np-note-btn"
        data-on={draft.note ? "" : undefined}
        data-tone={dropped ? "warn" : undefined}
        onClick={() => {
          setUi({ noteOpen: true });
          np.act.focus("#np-note");
        }}
      >
        <FileText size={16} aria-hidden="true" />
        <span className="np-one">
          {dropped
            ? t("novoPedido.extras.noteNotSent")
            : draft.note
              ? t("novoPedido.extras.noteShort", { note: draft.note })
              : t("novoPedido.extras.note")}
        </span>
      </button>
      ) : null}
      <AdjustButton />
      {when ? (
        <span className="np-xbtn np-static">
          <Clock size={16} aria-hidden="true" />
          {when}
        </span>
      ) : null}
    </div>
  );
}

/**
 * O botao dos Ajustes, ao lado da Observacao (prototipo aprovado): so com pelo
 * menos uma secao anunciada pelo servidor neste canal. Com um desconto que
 * trava o envio (maior que os itens, falta o gerente), fica em alerta.
 */
export function AdjustButton() {
  const np = useNp();
  const { t, draft } = np;
  const count = adjustCount(draft.adjust, draft.channel);
  // Com ajuste guardado o botao fica, mesmo sem secao anunciada: e la que se tira.
  if ((!np.adjust.any && !count) || draft.created) return null;
  const state = np.adjust.discount;
  const bad = Boolean((state && !state.ok) || (np.adjust.fee && !np.adjust.fee.ok) || (np.adjust.service && !np.adjust.service.ok) || np.missing?.code === "adjustOff");
  return (
    <button
      type="button"
      className="np-xbtn"
      id="np-adj-btn"
      data-on={count ? "" : undefined}
      data-bad={bad ? "" : undefined}
      aria-label={
        draft.channel === "mesa"
          ? count
            ? t("novoPedido.adjust.service.buttonAriaCount", { count })
            : t("novoPedido.adjust.service.buttonAria")
          : count
            ? t("novoPedido.adjust.buttonAriaCount", { count })
            : t("novoPedido.adjust.buttonAria")
      }
      onClick={np.act.openAdjust}
    >
      {bad ? <AlertTriangle size={16} aria-hidden="true" /> : <SlidersHorizontal size={16} aria-hidden="true" />}
      <span className="np-one">{t("novoPedido.adjust.button")}</span>
      {count ? <small>· {count}</small> : null}
    </button>
  );
}

/** As linhas dos ajustes nos totais (a mesma fonte da comanda). */
export function AdjustLines() {
  const np = useNp();
  const { t, draft } = np;
  const extra = draft.channel !== "mesa" && np.adjust.totals.surchargeCents ? draft.adjust?.surcharge ?? null : null;
  const extraLine = extra ? (
    <span className="aj-dl" id="np-adj-extra">
      {t("novoPedido.adjust.extra.line", {
        name: extra.pick === "pack" || extra.pick === "extra" ? t(`novoPedido.adjust.extra.${extra.pick}`) : extra.label,
        amount: np.money(extra.cents),
      })}
    </span>
  ) : null;
  // A taxa trocada saiu porque o endereco mudou: o aviso no lugar dela.
  const feeReset =
    draft.channel === "entrega" && np.ui.feeReset != null && !draft.adjust?.fee ? (
      <span className="aj-dl bad" id="np-adj-fee-reset" role="status">
        {t("novoPedido.adjust.fee.reset", { amount: np.money(np.ui.feeReset) })}
      </span>
    ) : null;
  return (
    <>
      <DiscountLine />
      <ServiceLine />
      {feeReset}
      {extraLine}
    </>
  );
}

/** O servico desta conta (mesa): o % e o motivo, ou o que falta. */
function ServiceLine() {
  const np = useNp();
  const { t, draft } = np;
  const state = np.adjust.service;
  const saved = draft.adjust?.service;
  if (!state || !saved || draft.channel !== "mesa" || draft.created) return null;
  const why = reasonOf(np, saved.reason);
  if (state.reauth) {
    return (
      <span className="aj-dl bad" id="np-adj-svc">
        {t("novoPedido.adjust.service.lineBad", { pct: state.pct })}
      </span>
    );
  }
  if (saved.mode === "house") {
    return (
      <span className="aj-dl" id="np-adj-svc">
        {t("novoPedido.adjust.service.lineHouse", { pct: state.pct })}
      </span>
    );
  }
  return (
    <span className="aj-dl" id="np-adj-svc">
      {state.pct === 0 ? t("novoPedido.adjust.service.lineNone", { why }) : t("novoPedido.adjust.service.line", { pct: state.pct, why })}
    </span>
  );
}

function DiscountLine() {
  const np = useNp();
  const { t, draft } = np;
  const state = np.adjust.discount;
  const saved = draft.adjust?.discount;
  if (!state || !saved || draft.created) return null;
  const why = reasonOf(np, saved.reason);
  const bad = state.over
    ? t("novoPedido.adjust.lineBadOver")
    : state.reauth
        ? t("novoPedido.adjust.lineBadReauth")
        : "";
  return (
    <span className={bad ? "aj-dl bad" : "aj-dl"} id="np-adj-line">
      {bad
        ? t("novoPedido.adjust.lineBad", { amount: np.money(-state.cents), bad })
        : t("novoPedido.adjust.line", { amount: np.money(-state.cents), why })}
    </span>
  );
}

const REASON_TEXT: Record<string, string> = {
  courtesy: "novoPedido.adjust.reasonCourtesy",
  houseError: "novoPedido.adjust.reasonHouseError",
  frequent: "novoPedido.adjust.reasonFrequent",
  other: "novoPedido.adjust.reasonOther",
};

function reasonOf(np: { t: (key: string) => string }, reason: { code: string | null; other: string }): string {
  if (!reason.code) return "";
  if (reason.code === "other") return reason.other.trim();
  return np.t(REASON_TEXT[reason.code]).toLocaleLowerCase();
}

/* ------------------------------- pagamento ------------------------------- */

export const METHODS: Array<{ id: PayMethod; icon: typeof Banknote; key: string }> = [
  { id: "dinheiro", icon: Banknote, key: "cash" },
  { id: "cartao", icon: CreditCard, key: "card" },
  { id: "pix", icon: QrCode, key: "pix" },
];

function Pay({ tight = false, onExpand }: { tight?: boolean; onExpand?: () => void }) {
  const np = useNp();
  const { t, draft } = np;
  const pay = draft.payment;
  const channel = draft.channel;
  const frozen = draft.submit.state === "sending" || draft.submit.state === "unknown" || draft.submit.state === "ok" || draft.submit.state === "elsewhere";
  const patch = (value: Partial<typeof pay>) => np.dispatch({ type: "payment", patch: value });
  // A observacao aberta: o pagamento vira uma linha, para ela caber sem
  // rolar por dentro (68). A mesa fecha a conta na mesa e nao tem forma aqui.
  if (np.ui.noteOpen && !draft.created && channel !== "mesa") return <PayCompact frozen={frozen} onExpand={onExpand} />;
  // A lista sem o minimo de linhas a vista (M2): no balcao e na retirada a
  // forma vira a mesma linha, menos quando o que falta e dela (o Falta leva
  // ate as opcoes) ou o recebimento ja comecou.
  const payMissing = Boolean(np.missing && ["pay", "cash", "wallet"].includes(np.missing.focus));
  if (tight && !draft.created && (channel === "balcao" || channel === "retirada") && !payMissing && !np.ui.walletAsk) {
    return <PayCompact frozen={frozen} onExpand={onExpand} />;
  }
  const pickMethod = (method: PayMethod) => {
    patch({ method, cashCents: null, cardKind: null, editing: method === "dinheiro" || method === "cartao" });
    np.setUi({ walletAsk: np.ui.walletAsk });
    np.act.focus(method === "dinheiro" ? "#np-cash-first" : method === "cartao" ? "#np-card-first" : "#np-pay-first");
  };

  if (channel === "entrega" && !draft.created) return <PayEntrega />;

  // Mesa: a conta fecha na mesa, com a maquininha (o garcom leva so ela).
  if (channel === "mesa") {
    return (
      <section className="np-pay">
        <h3 className="np-sec-h">
          {t("novoPedido.pay.tableTitle")}
          <small>{t("novoPedido.pay.tableSub")}</small>
        </h3>
        <p className="np-help">{t("novoPedido.pay.tableHelp")}</p>
      </section>
    );
  }

  if (channel === "balcao" && !np.canReceive && !draft.created) {
    return (
      <section className="np-pay">
        <h3 className="np-sec-h">
          {t("novoPedido.pay.laterTitle")}
          <small>{t("novoPedido.pay.laterSub")}</small>
        </h3>
        <p className="np-msg">
          <Lock size={16} aria-hidden="true" />
          {t("novoPedido.pay.noReceive")}
        </p>
        <LaterMethod frozen={frozen} />
      </section>
    );
  }

  const created = Boolean(draft.created);
  const title = created ? (
    <h3 className="np-sec-h">
      {t("novoPedido.pay.receiveTitle")}
      <small>{t("novoPedido.pay.receiveSub")}</small>
    </h3>
  ) : channel === "retirada" ? (
    <h3 className="np-sec-h">
      {t("novoPedido.pay.pickupTitle")}
      <small>{t("novoPedido.pay.pickupSub")}</small>
    </h3>
  ) : (
    <h3 className="np-sec-h">
      {t("novoPedido.pay.chargeTitle")}
      <small>{t("novoPedido.pay.chargeSub")}</small>
    </h3>
  );

  const charging = created || (channel === "balcao" && pay.mode === "agora");
  // Troco acima do teto do balcao: as notas ficam abertas, com o aviso, onde
  // o valor se corrige (#79); o resumo esconderia o problema.
  const overCap =
    !created &&
    pay.method === "dinheiro" &&
    Boolean(pay.cashCents) &&
    np.counterChangeLimit > 0 &&
    (pay.cashCents ?? 0) - np.total > np.counterChangeLimit;
  if (pay.method && !pay.editing && !overCap && (charging || channel === "retirada")) {
    return (
      <section className="np-pay">
        {title}
        <PaySummary
          disabled={frozen || draft.submit.state === "payfail" || draft.submit.state === "payunknown"}
        />
        {np.cashClosed && charging ? <WalletHint /> : null}
        {np.ui.walletAsk ? <WalletAsk /> : null}
      </section>
    );
  }

  const options =
    channel === "retirada"
      ? [...METHODS, { id: "later" as const, icon: Clock, key: "later" }]
      : created
        ? METHODS
        : [...METHODS, { id: "later" as const, icon: Clock, key: "later" }];
  const selected =
    channel === "retirada"
      ? pay.method ?? "later"
      : created
        ? pay.method
        : pay.mode === "depois"
          ? "later"
          : pay.method;
  const active = Math.max(0, options.findIndex((option) => option.id === selected));
  return (
    <section className="np-pay">
      {title}
      <div
        className="np-payopts"
        role="radiogroup"
        aria-label={created ? t("novoPedido.pay.groupReceive") : t("novoPedido.pay.group")}
        style={{ ["--n" as string]: String(options.length) }}
        onKeyDown={(event) => roveKeys(event, 1)}
      >
        {options.map((option, index) => {
          const Icon = option.icon;
          const on = selected === option.id;
          return (
            <button
              type="button"
              key={option.id}
              className="np-payopt"
              id={index === 0 ? "np-pay-first" : undefined}
              data-rv=""
              tabIndex={index === active ? 0 : -1}
              role="radio"
              aria-checked={on}
              disabled={frozen}
              onClick={() => {
                if (option.id === "later") {
                  // Cobrar depois guarda a forma que o cliente disse (#78); a
                  // nota so fica quando a loja registra troco.
                  patch(
                    channel === "retirada"
                      ? { method: null, editing: true }
                      : { mode: "depois", editing: true, ...(np.counterChangeLimit > 0 ? {} : { cashCents: null }) },
                  );
                  return;
                }
                if (channel === "balcao" && !created) patch({ mode: "agora" });
                if (channel === "retirada") {
                  const askChange = option.id === "dinheiro" && np.counterChangeLimit > 0;
                  patch({ method: option.id, cashCents: null, cardKind: null, editing: askChange });
                  np.act.focus(askChange ? "#np-cash-first" : "#np-pay-first");
                  return;
                }
                pickMethod(option.id);
              }}
            >
              <Icon size={18} aria-hidden="true" />
              {t(`novoPedido.pay.${option.key}`)}
            </button>
          );
        })}
      </div>
      {charging && pay.method === "dinheiro" ? <CashChips /> : null}
      {charging && pay.method === "cartao" ? <CardKind /> : null}
      {channel === "retirada" && pay.method === "dinheiro" && (pay.editing || overCap) && np.counterChangeLimit > 0 ? (
        <CashChips change limit={np.counterChangeLimit} />
      ) : null}
      {channel === "balcao" && !created && pay.mode === "depois" ? <LaterMethod frozen={frozen} /> : null}
      {channel === "retirada" && !pay.method ? <p className="np-help">{t("novoPedido.pay.pickupLater")}</p> : null}
      {np.cashClosed && charging ? <WalletHint /> : null}
      {np.ui.walletAsk ? <WalletAsk /> : null}
    </section>
  );
}


/**
 * "Cobrar depois" no balcao (ou sem a permissao de receber): como o cliente
 * disse que vai pagar, opcional. Vai na comanda (#78); o "troco para" so com
 * o teto do balcao (a loja que nao registra troco imprime valor exato).
 */
export function LaterMethod({ frozen }: { frozen: boolean }) {
  const np = useNp();
  const { t, draft } = np;
  const pay = draft.payment;
  const patch = (value: Partial<typeof pay>) => np.dispatch({ type: "payment", patch: value });
  return (
    <div className="np-laterhow">
      <div className="np-row" role="group" aria-labelledby="np-laterhow-lbl">
        <span className="np-lbl" id="np-laterhow-lbl">
          {t("novoPedido.pay.laterHow")}
        </span>
        {METHODS.map((option) => {
          const Icon = option.icon;
          const on = pay.method === option.id;
          return (
            <button
              type="button"
              key={option.id}
              className="np-chip"
              id={`np-later-${option.id}`}
              aria-pressed={on}
              disabled={frozen}
              onClick={() =>
                patch(on ? { method: null, cashCents: null } : { mode: "depois", method: option.id, cashCents: null, cardKind: null })
              }
            >
              <Icon size={16} aria-hidden="true" />
              {t(`novoPedido.pay.${option.key}`)}
            </button>
          );
        })}
      </div>
      {pay.method === "dinheiro" && np.counterChangeLimit > 0 ? <CashChips change limit={np.counterChangeLimit} /> : null}
    </div>
  );
}

/**
 * Entrega: como o cliente paga NA PORTA, obrigatorio (sem isto a comanda e a
 * via do entregador diziam "Confirmar com a loja"). Dinheiro pergunta o
 * troco; cartao e Pix so avisam o que o entregador leva.
 */
function PayEntrega() {
  const np = useNp();
  const { t, draft } = np;
  const pay = draft.payment;
  const frozen = draft.submit.state === "sending" || draft.submit.state === "unknown" || draft.submit.state === "ok" || draft.submit.state === "elsewhere";
  const options: Array<{ id: PayMethod; icon: typeof Banknote; key: string }> = [
    ...METHODS,
    ...(np.acceptsVoucher ? [{ id: "vale" as const, icon: Ticket, key: "voucher" }] : []),
  ];
  const missingPay = !pay.method;
  const title = (
    <h3 className="np-sec-h">
      {t("novoPedido.pay.pickupTitle")}
      <small className={missingPay ? "np-req" : "np-reqok"}>{t("novoPedido.pay.required")}</small>
    </h3>
  );
  if (pay.method && !pay.editing) {
    return (
      <section className="np-pay">
        {title}
        <PaySummary disabled={frozen} />
      </section>
    );
  }
  const active = Math.max(0, options.findIndex((option) => option.id === pay.method));
  return (
    <section className="np-pay">
      {title}
      <div
        className="np-payopts"
        role="radiogroup"
        aria-label={t("novoPedido.pay.group")}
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
              aria-checked={pay.method === option.id}
              disabled={frozen}
              onClick={() => {
                const cash = option.id === "dinheiro";
                np.dispatch({ type: "payment", patch: { method: option.id, cashCents: null, cardKind: null, editing: cash } });
                np.act.focus(cash ? "#np-cash-first" : "#np-pay-first");
              }}
            >
              <Icon size={18} aria-hidden="true" />
              {t(`novoPedido.pay.${option.key}`)}
            </button>
          );
        })}
      </div>
      {pay.method === "dinheiro" ? <CashChips change /> : null}
    </section>
  );
}

/**
 * O pagamento numa linha enquanto a observacao esta aberta (68), no molde do
 * resumo do pagamento: a forma escolhida (ou o que falta escolher) e o
 * "Trocar", que fecha a observacao (o texto fica) e volta as opcoes.
 */
export function PayCompact({ frozen, onExpand }: { frozen: boolean; onExpand?: () => void }) {
  const np = useNp();
  const { t, draft } = np;
  const pay = draft.payment;
  const channel = draft.channel;
  const later = channel === "balcao" && (pay.mode === "depois" || !np.canReceive);
  const text = pay.method
    ? payText(np).main
    : later
      ? t("novoPedido.conferir.payLater")
      : channel === "retirada"
        ? t("novoPedido.conferir.payPickup")
        : t("novoPedido.conferir.payTbd");
  const Icon = pay.method === "cartao" ? CreditCard : pay.method === "pix" ? QrCode : pay.method === "vale" ? Ticket : pay.method ? Banknote : Clock;
  return (
    <div className="np-pay-sum np-pay-compact" id="np-pay-compact">
      <Icon size={18} aria-hidden="true" />
      <span className="np-tx">
        <b>{text}</b>
      </span>
      {frozen ? null : (
        <button
          type="button"
          className="np-link"
          id="np-pay-first"
          onClick={() => {
            // Fecha a observacao (68) e abre a forma inteira enquanto o
            // operador mexe nela (M2).
            np.setUi({ noteOpen: false });
            onExpand?.();
            np.act.focus("#np-pay-first");
          }}
        >
          {t("novoPedido.pay.change")}
        </button>
      )}
    </div>
  );
}

function PaySummary({ disabled }: { disabled: boolean }) {
  const np = useNp();
  const { t, draft } = np;
  const pay = draft.payment;
  const text = payText(np);
  const short =
    pay.method === "dinheiro" && pay.cashCents && pay.cashCents > 0 && pay.cashCents < np.total && np.draft.channel !== "entrega";
  const Icon = pay.method === "cartao" ? CreditCard : pay.method === "pix" ? QrCode : pay.method === "vale" ? Ticket : Banknote;
  return (
    <div className="np-pay-sum">
      <Icon size={18} aria-hidden="true" />
      <span className="np-tx">
        <b>{text.main}</b>
        {short ? (
          <small className="np-danger">{t("novoPedido.pay.shortSum", { total: np.money(np.total) })}</small>
        ) : text.sub ? (
          <small>{text.sub}</small>
        ) : null}
      </span>
      {disabled ? null : (
        <button
          type="button"
          className="np-link"
          id="np-pay-first"
          onClick={() => {
            np.dispatch({ type: "payment", patch: { editing: true } });
            np.act.focus(pay.method === "dinheiro" ? "#np-cash-first" : "#np-pay-first");
          }}
        >
          {t("novoPedido.pay.change")}
        </button>
      )}
    </div>
  );
}

/** O "Outro" do dinheiro em centavos, pelo parser da casa; `null` = nao vale. */
function cashOf(text: string): number | null {
  if (!text) return null;
  const parsed = parseMoneyInput(text);
  return parsed.ok && parsed.cents > 0 ? parsed.cents : null;
}

export function CashChips({ change = false, limit }: { change?: boolean; limit?: number }) {
  const np = useNp();
  const { t, draft } = np;
  const pay = draft.payment;
  const total = np.total;
  // "Troco para quanto" (notas acima do total, so as que cabem no teto do
  // canal: entrega, ou balcao e retirada). Cobrar agora: o valor entregue.
  const cap = limit ?? np.changeLimit;
  const chips = change ? changeSuggestions(total, cap) : receivedChips(total);
  // O valor ja escolhido volta no formato da loja (o mesmo que o parser le).
  const [other, setOther] = useState(() =>
    pay.cashCents && !chips.includes(pay.cashCents)
      ? formatNumber(pay.cashCents / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : "",
  );
  // "Outro" que o parser da casa recusou ("10.5" numa loja de virgula): avisa
  // no proprio campo quando ele sai (ou no Enter) e nunca cobra (A1).
  const [otherBad, setOtherBad] = useState(false);
  const patch = (value: Partial<typeof pay>) => np.dispatch({ type: "payment", patch: value });
  const pick = (cents: number) => {
    setOther("");
    setOtherBad(false);
    patch({ cashCents: cents, editing: false });
    np.act.focus("#np-pay-first");
  };
  const active = Math.max(0, pay.cashCents === 0 ? 0 : chips.indexOf(pay.cashCents ?? -1) + 1);
  const short = pay.cashCents && pay.cashCents > 0 && pay.cashCents < total;
  // Troco acima do teto: no "troco para" (o teto do canal) e no recebido do
  // balcao quando a loja registra troco (#79).
  const overBy = pay.cashCents ? pay.cashCents - total : 0;
  const over = change ? overBy > cap : np.counterChangeLimit > 0 && overBy > np.counterChangeLimit;
  const shownCap = change ? cap : np.counterChangeLimit;
  return (
    <>
      <div
        className="np-cash"
        role="radiogroup"
        aria-label={change ? t("novoPedido.pay.changeFor") : t("novoPedido.pay.received")}
        onKeyDown={(event) => {
          if ((event.target as HTMLElement).tagName !== "INPUT") roveKeys(event, 1);
        }}
      >
        <button
          type="button"
          className="np-chip"
          id="np-cash-first"
          data-rv=""
          tabIndex={active === 0 ? 0 : -1}
          role="radio"
          aria-checked={pay.cashCents === 0}
          onClick={() => pick(0)}
        >
          {t("novoPedido.pay.noChange")}
        </button>
        {chips.map((cents, index) => (
          <button
            type="button"
            key={cents}
            className="np-chip"
            data-rv=""
            tabIndex={active === index + 1 ? 0 : -1}
            role="radio"
            aria-checked={pay.cashCents === cents && !other}
            onClick={() => pick(cents)}
          >
            {np.money(cents).replace(/,00$/, "")}
          </button>
        ))}
        <input
          id="np-cash-other"
          className="np-input"
          inputMode="decimal"
          autoComplete="off"
          placeholder={t("novoPedido.pay.other")}
          aria-label={t("novoPedido.pay.otherLabel")}
          aria-invalid={otherBad || ((short || over) && other) ? "true" : undefined}
          value={other}
          onChange={(event) => {
            const text = event.target.value.replace(/[^\d,.]/g, "");
            setOther(text);
            setOtherBad(false);
            // O parser da casa (money-core, o mesmo do Vender): "10,5" e
            // "1.000,00" valem; "10.5" e "50.50" numa loja de virgula sao
            // ambiguos e nao viram valor (antes o ponto sumia: R$ 105,00).
            patch({ cashCents: cashOf(text) });
          }}
          onBlur={() => {
            if (other && cashOf(other) === null) setOtherBad(true);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
            if (other && cashOf(other) === null) {
              event.preventDefault();
              setOtherBad(true);
              return;
            }
            if (pay.cashCents && pay.cashCents >= total && !over) {
              event.preventDefault();
              patch({ editing: false });
              np.act.focus("#np-pay-first");
            }
          }}
        />
      </div>
      {otherBad ? (
        <p className="np-msg" data-tone="danger" role="status">
          {t("novoPedido.pay.otherFormat", { example: np.money(1050) })}
        </p>
      ) : short ? (
        <p className="np-msg" data-tone="danger" role="status">
          {change ? t("novoPedido.pay.changeShort", { total: np.money(total) }) : t("novoPedido.pay.short", { total: np.money(total) })}
        </p>
      ) : over ? (
        <p className="np-msg" data-tone="danger" role="status">
          {t("novoPedido.pay.changeMax", { max: np.money(shownCap) })}
        </p>
      ) : null}
    </>
  );
}

export function CardKind() {
  const np = useNp();
  const { t, draft } = np;
  const kind = draft.payment.cardKind;
  return (
    <div className="np-cash" role="radiogroup" aria-label={t("novoPedido.pay.cardKind")} onKeyDown={(event) => roveKeys(event, 1)}>
      {(["CREDIT", "DEBIT"] as const).map((value, index) => (
        <button
          type="button"
          key={value}
          className="np-chip"
          id={index === 0 ? "np-card-first" : undefined}
          data-rv=""
          tabIndex={(kind ? kind === value : index === 0) ? 0 : -1}
          role="radio"
          aria-checked={kind === value}
          onClick={() => {
            np.dispatch({ type: "payment", patch: { cardKind: value, editing: false } });
            np.act.focus("#np-pay-first");
          }}
        >
          <CreditCard size={16} aria-hidden="true" />
          {t(value === "CREDIT" ? "novoPedido.pay.credit" : "novoPedido.pay.debit")}
        </button>
      ))}
    </div>
  );
}

export function WalletHint() {
  const np = useNp();
  if (np.ui.walletAsk) return null;
  return (
    <p className="np-msg" data-tone="warn">
      <Lock size={16} aria-hidden="true" />
      <span>{np.t("novoPedido.pay.cashClosed")}</span>
    </p>
  );
}

export function WalletAsk() {
  const np = useNp();
  const { t, ui, setUi } = np;
  return (
    <div className="np-box np-wallet" data-tone="warn">
      <p className="np-msg">
        <Lock size={16} aria-hidden="true" />
        <span>{t("novoPedido.receive.walletAsk")}</span>
      </p>
      <input
        id="np-wallet"
        className="np-input"
        autoComplete="off"
        maxLength={200}
        aria-label={t("novoPedido.receive.walletLabel")}
        placeholder={t("novoPedido.receive.walletPlaceholder")}
        value={ui.walletReason}
        onChange={(event) => setUi({ walletReason: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Enter" && ui.walletReason.trim().length >= 3) {
            event.preventDefault();
            np.act.submit();
          }
        }}
      />
    </div>
  );
}

/* --------------------------------- totais -------------------------------- */

export function Totals({ novo = false }: { novo?: boolean }) {
  const np = useNp();
  const { t, draft } = np;
  const items = itemsTotal(draft.lines);
  const delivery = draft.channel === "entrega" && !draft.created;
  // A taxa que vale (a do gerente, ou a cotada): a mesma do total e do corpo.
  const fee = delivery ? (deliveryFee(draft) === null ? null : np.adjust.totals.feeCents) : null;
  const feeText = feeLabel(np);
  // Comanda viva (decisao 8): o grande e o TOTAL; o troco vai na linha do dinheiro.
  if (np.change && !novo) {
    return (
      <div className="np-totals np-has-change" aria-live="polite">
        <div className="np-det">
          {delivery ? <span>{t("novoPedido.totals.itemsFee", { items: np.money(items), fee: np.money(fee ?? 0) })}</span> : null}
          {!delivery && (np.adjust.discount || np.adjust.totals.surchargeCents) ? (
            <span>{t("novoPedido.totals.items", { amount: np.money(items) })}</span>
          ) : null}
          <AdjustLines />
          <span className="np-tsm">
            {t("novoPedido.totals.total")} <b>{np.money(np.total)}</b>
          </span>
        </div>
        <div className="np-tot np-chg">
          <span className="np-tlab">{delivery ? t("novoPedido.totals.takeChange") : t("novoPedido.totals.change")}</span>
          <b>
            <Money text={np.money(np.change)} />
          </b>
        </div>
      </div>
    );
  }
  // Mesa: a conta depois de lancar, na regra do servidor (com a taxa de
  // servico e o desconto). Sem os dados para a conta exata, so os fatos: os
  // itens (com "+ servico" so quando se sabe que ha servico) e o que ha na
  // conta agora. O valor da conta mora num lugar so por tela (M2): no passo 1
  // do largo o cartao da mesa ja o mostra, entao aqui nao se repete.
  const mesa = np.mesa;
  // Comanda viva: o que ja esta na conta mora na faixa do topo das linhas.
  const cardShown = (np.mode === "wide" && np.ui.tab === "client") || novo;
  const serviceKnown = mesa.servicePercent != null ? mesa.servicePercent > 0 : Boolean(mesa.bill?.serviceFeeCents);
  const otherCents = (lines: { cents: number }[]) => lines.reduce((sum, line) => sum + line.cents, 0);
  const mesaRows =
    draft.channel === "mesa" && !draft.created ? (
      mesa.projection ? (
        <>
          <span>{t("novoPedido.totals.items", { amount: np.money(items) })}</span>
          {mesa.together.length ? (
            <span id="np-table-together">{t("novoPedido.totals.tableTogether", { amount: np.money(otherCents(mesa.together)) })}</span>
          ) : null}
          {mesa.foreign.length ? (
            <span id="np-table-foreign">{t("novoPedido.totals.tableForeign", { amount: np.money(otherCents(mesa.foreign)) })}</span>
          ) : null}
          <span id="np-table-after">
            {mesa.projection.serviceCents
              ? t("novoPedido.totals.tableAfterService", {
                  amount: np.money(mesa.projection.totalCents),
                  service: np.money(mesa.projection.serviceCents),
                })
              : t("novoPedido.totals.tableAfter", { amount: np.money(mesa.projection.totalCents) })}
          </span>
          {mesa.paid ? (
            <span id="np-table-due">{t("novoPedido.totals.tableDue", { amount: np.money(Math.max(0, mesa.projection.totalCents - mesa.paid)) })}</span>
          ) : null}
        </>
      ) : (
        <>
          <span id="np-table-items">
            {serviceKnown && draft.lines.length
              ? t("novoPedido.totals.tableItemsService", { amount: np.money(items) })
              : t("novoPedido.totals.items", { amount: np.money(items) })}
          </span>
          {mesa.together.length ? (
            <span id="np-table-together">{t("novoPedido.totals.tableTogether", { amount: np.money(otherCents(mesa.together)) })}</span>
          ) : null}
          {mesa.onBill != null && !cardShown ? (
            <span id="np-table-now">{t("novoPedido.totals.tableNow", { amount: np.money(mesa.onBill) })}</span>
          ) : null}
        </>
      )
    ) : null;
  // Mesa com "Enviar junto": o envio leva os itens da outra pessoa, e o Total e
  // o mesmo do botao ("Itens" + "Vai junto"), nunca dois valores (B4).
  const togetherCents = draft.channel === "mesa" && !draft.created ? otherCents(mesa.together) : 0;
  return (
    <div className="np-totals" aria-live="polite">
      <div className="np-det">
        {mesaRows ?? <span>{t("novoPedido.totals.items", { amount: np.money(items) })}</span>}
        <AdjustLines />
        {feeText ? (
          <span className="np-feetot" key={`f${fee ?? "x"}`}>
            {feeText}
          </span>
        ) : null}
      </div>
      <div className="np-tot">
        <span className="np-tlab">{t("novoPedido.totals.total")}</span>
        <b id="np-total">
          <Money text={np.money(np.total + togetherCents)} />
        </b>
        {delivery && fee == null && draft.lines.length ? <small className="np-plusfee">{t("novoPedido.totals.plusFee")}</small> : null}
      </div>
    </div>
  );
}

/* ------------------------- botao, falta e cobranca ------------------------ */

/** "Falta: X." do que falta agora (os codigos de `rules.ts`, sem inventar nenhum). */
export function missingText(np: Np): string {
  const { t, missing } = np;
  if (!missing) return "";
  const what =
    missing.code === "finishBuild"
      ? t("novoPedido.missing.finishBuild", { name: (missing.name ?? "").slice(0, 24) })
      : missing.count !== undefined
        ? t(`novoPedido.missing.${missing.code}`, { count: missing.count })
        : t(`novoPedido.missing.${missing.code}`, {
            total: missing.total != null ? np.money(missing.total) : "",
            max: missing.max != null ? np.money(missing.max) : "",
            name: missing.name ?? "",
          });
  return t("novoPedido.missing.label", { what });
}

/** O envio parou por um motivo que nao e "falta" (outra aba, canal, incerto, recusa). */
export function submitError(np: Np): boolean {
  const state = np.draft.submit.state;
  return state === "elsewhere" || state === "unknown" || state === "refused" || np.missing?.code === "channelOff";
}

export function Falta({ novo = false }: { novo?: boolean }) {
  const np = useNp();
  const { t, draft, missing } = np;
  const state = draft.submit.state;
  // Mesa: a conta nao reabriu (nada foi lancado) ou reabriu e os itens nao
  // entraram. Tentar de novo retoma do ponto, sem reabrir duas vezes.
  const mesaText = draft.submit.code ? t(`novoPedido.mesa.${draft.submit.code}`, { code: draft.table?.code ?? "" }) : null;
  if (state === "elsewhere") {
    // A outra aba criou, abriu ou apagou este rascunho: o motivo fica aqui.
    return (
      <p className="np-falta np-err" id="np-falta" role="alert">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t(`novoPedido.submit.elsewhere.${draft.submit.where ?? "taken"}`, { code: draft.submit.msg ?? "" })}</span>
      </p>
    );
  }
  if (missing?.code === "channelOff") {
    // A Mesa sumiu para esta pessoa com o lancamento comecado: nada sai daqui,
    // nem o "Tentar de novo" (o motivo vence a falha incerta).
    return (
      <p className="np-falta np-err" id="np-falta" role="alert">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.missing.channelOff")}</span>
      </p>
    );
  }
  if (state === "unknown") {
    return (
      <p className="np-falta np-err" id="np-falta" role="alert" key={`e${draft.submit.tries}`}>
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{mesaText ?? t("novoPedido.submit.unknown")}</span>
      </p>
    );
  }
  if (state === "refused") {
    return (
      <p className="np-falta np-err" id="np-falta" role="alert">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{mesaText ?? (draft.submit.msg || t("novoPedido.submit.refused"))}</span>
      </p>
    );
  }
  // Comanda viva: o texto aparece DENTRO do botao (tracejado ambar); aqui
  // fica a mesma frase so para o leitor de tela (a descricao do botao).
  if (missing && (state === "idle" || state === "created")) {
    return (
      <p className={novo ? "np-falta np-sr" : "np-falta"} id="np-falta" role="status">
        {novo ? null : <AlertTriangle size={16} aria-hidden="true" />}
        <span className="np-one">{missingText(np)}</span>
      </p>
    );
  }
  return <p className={novo ? "np-falta np-sr" : "np-falta"} id="np-falta" role="status" />;
}

/** O maior intervalo de duplo clique do sistema (Windows: 500 ms por padrao). */
const DOUBLE_CLICK_MS = 600;

export function Primary() {
  const np = useNp();
  const ownClick = useRef(Number.NEGATIVE_INFINITY);
  const { t, draft } = np;
  const state = draft.submit.state;
  const blocked =
    (Boolean(np.missing) && (state === "idle" || state === "refused" || state === "created")) ||
    np.missing?.code === "channelOff";
  // Mesa: o envio leva o rascunho inteiro da sessao; com itens de outra pessoa
  // mandados junto, o botao diz o valor que vai para a cozinha (38).
  const together = draft.channel === "mesa" ? np.mesa.together.reduce((sum, line) => sum + line.cents, 0) : 0;
  const total = np.money(np.total + together);
  // Comanda viva: faltando algo, o botao mostra o "Falta: X" em tracejado
  // ambar e o toque leva ate o campo (o rotulo de sempre fica para o leitor
  // de tela; a frase da falta e a descricao, `#np-falta`).
  const need = np.desenhoNovo && blocked && Boolean(np.missing) && (state === "idle" || state === "created");
  let content;
  if (state === "sending") {
    content = (
      <>
        <Loader2 size={18} className="ndl-spin" aria-hidden="true" />
        {draft.submit.stage === "receive"
          ? t("novoPedido.primary.receiving")
          : draft.submit.stage === "check"
            ? t("novoPedido.primary.checking")
            : draft.submit.stage === "resume"
              ? t("novoPedido.primary.resuming")
              : draft.channel === "mesa"
                ? t("novoPedido.primary.launching")
                : t("novoPedido.primary.sending")}
      </>
    );
  } else if (state === "ok") {
    content = (
      <>
        <Check size={20} aria-hidden="true" />
        {draft.channel === "balcao"
          ? t("novoPedido.primary.doneCounter", { code: draft.submit.msg ?? "" })
          : draft.channel === "mesa"
            ? t("novoPedido.primary.doneTable", { code: draft.submit.msg ?? "" })
            : t("novoPedido.primary.done", { code: draft.submit.msg ?? "" })}
      </>
    );
  } else if (state === "unknown") {
    content = (
      <>
        <RotateCcw size={18} aria-hidden="true" />
        {t("novoPedido.primary.retry", { total })}
      </>
    );
  } else if (state === "elsewhere") {
    content = t("novoPedido.primary.closeHere");
  } else {
    content = (
      <>
        {draft.channel === "mesa" && !draft.table
          ? t("novoPedido.primary.launchTableAny")
          : t(`novoPedido.primary.${np.primary}`, { code: draft.table?.code ?? "" })}
        {" · "}
        <Money text={total} />
      </>
    );
  }
  if (need) {
    content = (
      <>
        <span className="np-sr">{content}</span>
        <span className="npk-need" aria-hidden="true">
          <AlertTriangle size={18} aria-hidden="true" />
          <span className="npk-need-tx">{missingText(np)}</span>
          <ArrowRight size={18} aria-hidden="true" />
        </span>
      </>
    );
  }
  return (
    <button
      type="button"
      className="np-btn np-primary"
      data-v="primary"
      data-state={state}
      data-need={need ? "" : undefined}
      aria-disabled={blocked ? "true" : undefined}
      aria-busy={state === "sending" ? "true" : undefined}
      aria-describedby="np-falta"
      // O 2o toque de um toque duplo no "Adicionar" do Quadro (o mesmo canto) e
      // o Enter repetido nunca lancam o pedido; o toque de depois vale.
      onKeyDown={(event) => {
        if ((event.key === "Enter" || event.key === " ") && (event.repeat || np.act.justLeftBuild(eventTime(event.nativeEvent)))) {
          event.preventDefault();
          swallowed(event.currentTarget);
        }
      }}
      onClick={(event) => {
        // Hora do EVENTO (com a CPU lenta o 2o clique chega 1 s depois de feito).
        const now = eventTime(event.nativeEvent);
        if (event.detail === 1) ownClick.current = now;
        // Engolido: o mesmo sinal da montagem, no proprio botao (B4).
        if (event.detail >= 1 && np.act.justLeftBuild(now)) return swallowed(event.currentTarget);
        // O 2o clique de um duplo clique cujo 1o NAO nasceu aqui (o duplo
        // clique do Windows vale ate 500 ms, alem da janela de 400 ms): R5.
        if (event.detail >= 2 && now - ownClick.current > DOUBLE_CLICK_MS) return swallowed(event.currentTarget);
        // Comanda viva: faltando algo, o botao balanca e o campo acende.
        if (need) pointToMissing(event.currentTarget);
        np.act.submit();
      }}
    >
      {content}
    </button>
  );
}

/**
 * O botao que falta algo (Comanda viva): ele balanca no lugar (o sinal da
 * casa) e o campo que o "Falta" pede acende depois que o foco chega nele.
 */
export function pointToMissing(button: Element | null) {
  nudge(button);
  window.setTimeout(() => {
    const target = document.activeElement;
    if (!(target instanceof HTMLElement) || !target.closest(".np-modal") || target.matches(".np-primary")) return;
    target.classList.remove("npk-flash");
    void target.offsetWidth;
    target.classList.add("npk-flash");
    window.setTimeout(() => target.classList.remove("npk-flash"), 1_100);
  }, 120);
}

/** Depois de criado (balcao com "Cobrar agora"): o pedido ja esta na cozinha. */
export function PayStatus() {
  const np = useNp();
  const { t, draft } = np;
  const created = draft.created;
  if (!created) return null;
  const state = draft.submit.state;
  const total = np.money(created.totalCents);
  if (state === "payfail") {
    return (
      <>
        <div className="np-paystat" data-tone="danger" role="alert">
          <p className="np-msg">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              <b>{t("novoPedido.receive.head", { code: created.code })}</b> {draft.submit.msg} {t("novoPedido.receive.failed")}
            </span>
          </p>
        </div>
        <button type="button" id="np-retry-pay" className="np-btn np-primary" data-v="primary" onClick={np.act.receive}>
          <RotateCcw size={18} aria-hidden="true" />
          {t("novoPedido.receive.retry", { total })}
        </button>
        <div className="np-actrow">
          <button type="button" className="np-btn" data-v="ghost" onClick={np.act.otherMethod}>
            {t("novoPedido.receive.otherMethod")}
          </button>
          <button type="button" className="np-btn" data-v="ghost" id="np-pay-later" onClick={np.act.payLater}>
            {t("novoPedido.receive.later")}
          </button>
        </div>
      </>
    );
  }
  if (state === "payunknown") {
    // Sem resposta e a conta relida ainda deve (ou nao deu para ler): nunca
    // "nao passou". "Tentar de novo" e a mesma chave; "Outra forma" e
    // "Cobrar depois" releem a conta antes de dizer qualquer coisa (A2).
    return (
      <>
        <div className="np-paystat" data-tone="warn" role="alert">
          <p className="np-msg">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              <b>{t("novoPedido.receive.head", { code: created.code })}</b>{" "}
              {draft.submit.msg === "unread" ? t("novoPedido.receive.unread") : t("novoPedido.receive.unknown")}
            </span>
          </p>
        </div>
        <button type="button" id="np-retry-pay" className="np-btn np-primary" data-v="primary" onClick={np.act.receive}>
          <RotateCcw size={18} aria-hidden="true" />
          {t("novoPedido.receive.retry", { total })}
        </button>
        <div className="np-actrow">
          <button type="button" className="np-btn" data-v="ghost" onClick={np.act.otherMethod}>
            {t("novoPedido.receive.otherMethod")}
          </button>
          <button type="button" className="np-btn" data-v="ghost" id="np-pay-later" onClick={np.act.payLater}>
            {t("novoPedido.receive.later")}
          </button>
        </div>
      </>
    );
  }
  if (state === "sending" || state === "ok") return null;
  return (
    <div className="np-paystat" data-tone="info">
      <p className="np-msg">
        <Check size={16} aria-hidden="true" />
        <span>
          <b>{t("novoPedido.receive.head", { code: created.code })}</b> {t("novoPedido.receive.due", { total })}
        </span>
      </p>
      <button type="button" className="np-link" id="np-pay-later" onClick={np.act.payLater}>
        {t("novoPedido.receive.later")}
      </button>
    </div>
  );
}
