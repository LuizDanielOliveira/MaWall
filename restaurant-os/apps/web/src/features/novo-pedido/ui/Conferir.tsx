import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { useNp } from "../np-context";
import { useBox } from "../hooks/use-box";
import {
  itemCount,
  itemsTotal,
  onlyDigits,
  PHONE_MIN_SEND,
} from "../model/rules";
import { formatPhone } from "../model/phone";
import { Pager } from "./bits";
import { Falta, PayStatus, Primary } from "./Sacola";
import { LineRow, Removed } from "./SacolaLinha";
import { HeldRow, HeldUndo } from "./Montando";
import { payText, feeLabel } from "./pay-text";
import { markPriceBelow, type PriceBelowCache } from "./price-below";
import { addressOf, composeAddress, quoteReady } from "../model/entrega";
import { reopenAtSend } from "../model/mesa";
import { formatNumber } from "../../../ui/formatters";

/*
 * CONFERIR COM O CLIENTE: a comanda inteira, para ler ao cliente, editavel no
 * lugar (tirar, mudar quantidade, abrir a montagem e voltar para ca). No
 * computador ocupa o corpo todo do modal em duas colunas, com total e botao
 * embaixo; o que nao cabe nas colunas visiveis vira a pagina seguinte.
 * Comentario sem acento (catraca de i18n).
 */

export function Conferir() {
  const np = useNp();
  const { t, draft, mode, ui } = np;
  const wide = mode === "wide";
  const ref = useRef<HTMLDivElement | null>(null);
  const box = useBox(ref);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState<Array<[number, number]>>([[0, 0]]);
  const priceBelow = useRef<PriceBelowCache>(new Map());

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const kids = [...element.children].filter((kid): kid is HTMLElement => kid.hasAttribute("data-pg"));
    // Nome longo (A4): decidido na forma normal, antes de paginar.
    kids.forEach((kid) => kid.removeAttribute("data-off"));
    markPriceBelow(element.querySelectorAll<HTMLElement>(".np-line[data-k]"), priceBelow.current, `${Math.round(box.w)}|${mode}`);
    const frame = element.getBoundingClientRect();
    const result: Array<[number, number]> = [];
    let start = 0;
    let guard = 0;
    while (start < kids.length && guard++ < 60) {
      kids.forEach((kid, index) => {
        if (index < start) kid.setAttribute("data-off", "");
        else kid.removeAttribute("data-off");
      });
      let end = start;
      for (let index = start; index < kids.length; index += 1) {
        const rect = kids[index].getBoundingClientRect();
        if (rect.right > frame.right + 1 || rect.bottom > frame.bottom + 1) break;
        end = index + 1;
      }
      if (end === start) end = start + 1;
      result.push([start, end]);
      start = end;
    }
    if (!result.length) result.push([0, 0]);
    const current = Math.min(page, result.length - 1);
    kids.forEach((kid, index) => {
      if (index < result[current][0] || index >= result[current][1]) kid.setAttribute("data-off", "");
      else kid.removeAttribute("data-off");
    });
    if (JSON.stringify(result) !== JSON.stringify(pages)) setPages(result);
    if (current !== page) setPage(current);
    // Mede de novo quando muda o pedido, a tela (desfazer, montagem) ou o tamanho.
  }, [page, pages, draft, ui, box.w, box.h, np.total, np.change, mode]);

  const total = np.total;
  const fee = feeLabel(np);
  const name = draft.customer.name.trim();
  const phone = onlyDigits(draft.customer.phone).length >= PHONE_MIN_SEND ? formatPhone(draft.customer.phone) : "";
  const brand = np.brandName(draft.brandId);
  const address = draft.channel === "entrega" ? addressOf(draft) : null;
  const quote = address ? quoteReady(address) : null;
  const head =
    draft.channel === "mesa"
      ? t("novoPedido.conferir.mesa", { code: draft.table?.code ?? "" })
      : draft.channel === "entrega"
      ? t("novoPedido.conferir.entrega", {
          who: [name, phone].filter(Boolean).join(" · ") || t("novoPedido.conferir.retiradaNoName"),
        })
      : draft.channel === "retirada"
      ? t("novoPedido.conferir.retirada", {
          who: [name, phone].filter(Boolean).join(" · ") || t("novoPedido.conferir.retiradaNoName"),
        })
      : name
        ? t("novoPedido.conferir.balcaoCall", { name })
        : t("novoPedido.conferir.balcao");
  const sub =
    address
      ? [
          composeAddress(address),
          quote && quote.km != null
            ? t("novoPedido.entrega.km", { km: formatNumber(quote.km, { maximumFractionDigits: 1 }) })
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : draft.channel === "retirada"
      ? np.prepMinutes
        ? t("novoPedido.extras.readyIn", { minutes: np.prepMinutes })
        : t("novoPedido.extras.readyAsap")
      : draft.channel === "mesa"
        ? t("novoPedido.conferir.mesaSub")
        : t("novoPedido.conferir.balcaoSub");
  // Mesa (66, como no prototipo): quantas pessoas, o que ja esta na conta e
  // quanto ela fica (a MESMA projecao da sacola, na regra do servidor), e o
  // aviso de que a conta pedida reabre ao lancar. Cada uma numa linha curta.
  const mesaSubs: string[] = [];
  if (draft.channel === "mesa" && draft.table) {
    const table = draft.table;
    const view = np.mesa.view;
    const free = !view?.sessionId && !table.progress.sessionId;
    const people = free ? table.people : view?.people ?? null;
    if (people) mesaSubs.push(t("novoPedido.mesa.peopleCount", { count: people }));
    if (!free && np.mesa.onBill != null) {
      mesaSubs.push(
        np.mesa.projection
          ? t("novoPedido.conferir.mesaBill", { now: np.money(np.mesa.onBill), after: np.money(np.mesa.projection.totalCents) })
          : t("novoPedido.mesa.sumOnBill", { amount: np.money(np.mesa.onBill) }),
      );
    }
    const together = np.mesa.together.reduce((sum, line) => sum + line.cents, 0);
    if (together) mesaSubs.push(t("novoPedido.totals.tableTogether", { amount: np.money(together) }));
    if (reopenAtSend(table, view, np.mesa.allowAfterRequest)) mesaSubs.push(t("novoPedido.mesa.reopenAtLaunch", { code: table.code }));
  }
  const pay = draft.payment;
  const chosen = payText(np);
  const payTxt = draft.created
    ? t("novoPedido.conferir.payDue")
    : draft.channel === "mesa"
      ? t("novoPedido.pay.tableHelp")
    : draft.channel === "balcao" && (pay.mode === "depois" || !np.canReceive)
      ? pay.method
        ? chosen.main
        : t("novoPedido.conferir.payLater")
      : pay.method
        ? chosen.main
        : draft.channel === "retirada"
          ? t("novoPedido.conferir.payPickup")
          : t("novoPedido.conferir.payTbd");

  const payNote = payTxt === chosen.main ? chosen.sub : "";

  const who = (
    <section className="np-cf-blk np-cf-who" data-pg="">
      <h4 className="np-cf-h">{brand ? t("novoPedido.conferir.brand", { brand }) : t("novoPedido.conferir.plain")}</h4>
      <p className="np-cf-main">{head}</p>
      {mesaSubs.length ? (
        mesaSubs.map((text, index) => (
          <p className="np-cf-sub" key={index}>
            {text}
          </p>
        ))
      ) : (
        <p className="np-cf-sub">{sub}</p>
      )}
    </section>
  );

  const rows: ReactNode[] = [];
  if (!wide) rows.push(<div key="who">{who}</div>);
  rows.push(
    <h4 className="np-cf-h np-cf-ih" data-pg="" key="ih">
      {t("novoPedido.conferir.items")}
      <small>{t("novoPedido.cart.count", { count: itemCount(draft.lines) })}</small>
    </h4>,
  );
  draft.lines.forEach((line, index) => {
    if (ui.removed && ui.removed.index === index) {
      rows.push(
        <div data-pg="" key={`rm${ui.removed.line.key}`}>
          <Removed id="np-undo-full" />
        </div>,
      );
    }
    rows.push(
      <div data-pg="" data-k={line.key} key={line.key}>
        <LineRow line={line} conferir />
      </div>,
    );
  });
  if (ui.removed && ui.removed.index >= draft.lines.length) {
    rows.push(
      <div data-pg="" key={`rm${ui.removed.line.key}`}>
        <Removed id="np-undo-full" />
      </div>,
    );
  }
  // Quadro: as montagens guardadas aparecem aqui tambem, com Retomar e o X
  // (o pedido nao sai com elas; o Conferir nunca vira beco sem saida).
  (draft.held ?? []).forEach((held, index) => {
    if (ui.heldUndo && ui.heldUndo.index === index) {
      rows.push(
        <div data-pg="" key={`hu${ui.heldUndo.at}`}>
          <HeldUndo />
        </div>,
      );
    }
    rows.push(
      <div data-pg="" key={`h${held.key}`}>
        <HeldRow held={held} />
      </div>,
    );
  });
  if (ui.heldUndo && ui.heldUndo.index >= (draft.held ?? []).length) {
    rows.push(
      <div data-pg="" key={`hu${ui.heldUndo.at}`}>
        <HeldUndo />
      </div>,
    );
  }
  if (draft.note.trim()) {
    rows.push(
      <section className="np-cf-blk" data-pg="" key="note">
        <h4 className="np-cf-h">{t("novoPedido.conferir.note")}</h4>
        <p className="np-cf-sub">{draft.note.trim()}</p>
      </section>,
    );
  }
  // Fora do largo nao ha rodape: Itens, Entrega, Total e Troco viram um bloco.
  if (!wide) {
    rows.push(
      <section className="np-cf-blk" data-pg="" key="sum" id="np-cf-sum">
        <p className="np-cf-sub">{t("novoPedido.conferir.itemsSum", { amount: np.money(itemsTotal(draft.lines)) })}</p>
        {fee ? <p className="np-cf-sub">{fee}</p> : null}
        <p className="np-cf-main">
          {t("novoPedido.totals.total")} {np.money(np.total)}
        </p>
        {np.change ? <p className="np-cf-sub">{t("novoPedido.conferir.changeSum", { amount: np.money(np.change) })}</p> : null}
      </section>,
    );
  }
  rows.push(
    <section className="np-cf-blk" data-pg="" key="pay">
      <h4 className="np-cf-h">{t("novoPedido.conferir.payment")}</h4>
      <p className="np-cf-main">{payTxt}</p>
      {payNote ? <p className="np-cf-sub">{payNote}</p> : null}
    </section>,
  );

  const back = () => {
    np.setUi({ view: "menu" });
    np.act.focus([".np-more", "#np-search"]);
  };

  return (
    <div className={`np-full${wide ? " np-full-wide" : ""}`} role="region" aria-label={t("novoPedido.conferir.title")}>
      <div className="np-build-head">
        <button type="button" className="np-link np-back" id="np-full-back" data-autofocus="" onClick={back}>
          <ChevronLeft size={18} aria-hidden="true" />
          {t("novoPedido.conferir.back")}
        </button>
        <h3>{t("novoPedido.conferir.title")}</h3>
        <small>{t("novoPedido.conferir.hint")}</small>
      </div>
      {wide ? who : null}
      <div className="np-cf" ref={ref} data-w={Math.round(box.w)}>
        {rows}
      </div>
      <Pager
        page={Math.min(page, pages.length - 1)}
        pages={pages.length}
        dots={false}
        label={t("novoPedido.conferir.page", { page: Math.min(page, pages.length - 1) + 1, pages: pages.length })}
        prevLabel={t("novoPedido.conferir.prev")}
        nextLabel={t("novoPedido.conferir.next")}
        onPage={setPage}
      />
      {wide ? (
        <div className="np-cf-foot">
          <div className="np-cf-sum">
            <span>{t("novoPedido.conferir.itemsSum", { amount: np.money(itemsTotal(draft.lines)) })}</span>
            {fee ? <span id="np-cf-fee">{fee}</span> : null}
            {np.change ? <span>{t("novoPedido.conferir.changeSum", { amount: np.money(np.change) })}</span> : null}
          </div>
          <div className="np-cf-total">
            <span>{t("novoPedido.totals.total")}</span>
            <b>{np.money(total)}</b>
          </div>
          <div className="np-cf-act">
            <PayStatus />
            {draft.submit.state === "payfail" || draft.submit.state === "payunknown" ? null : (
              <>
                <Falta />
                <Primary />
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
