import type { KeyboardEvent } from "react";
import { AlertTriangle, Check, Clock, Minus, Plus, Trash2, Undo2 } from "lucide-react";
import { useNp } from "../np-context";
import type { Line } from "../model/draft";
import { isFrozen, sentKeys } from "../model/draft";

/*
 * A LINHA DA COMANDA (e o Desfazer da que saiu): moram fora de `Sacola.tsx`
 * para `sacola-parts.tsx` (a ordem das linhas) importar sem ciclo. A Sacola,
 * a Comanda viva e o Conferir usam as mesmas.
 *
 * Comentario sem acento (catraca de i18n).
 */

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
