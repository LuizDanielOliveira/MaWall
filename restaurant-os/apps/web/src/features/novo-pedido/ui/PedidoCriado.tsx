import { useLayoutEffect, useRef } from "react";
import { Check } from "lucide-react";
import { useNp } from "../np-context";

/*
 * "PEDIDO CRIADO" (Comanda viva, decisao 6 do dono; so de 1280 px para cima e
 * so quando o host passa `onCreated`). O host ja recebeu o pedido na hora; a
 * tela cobre o corpo do modal com o tiquete (o codigo real, o canal, a marca,
 * os itens, o total e a frase do pouso) e ESPERA o operador: N ou Enter =
 * novo pedido (a sessao nasce de novo no mesmo canal), Esc ou Fechar = fecha.
 * As teclas moram na moldura (`NovoPedidoModal`); aqui, os botoes.
 * Comentario sem acento (catraca de i18n).
 */
export function PedidoCriado({ onAgain }: { onAgain: () => void }) {
  const np = useNp();
  const { t, ui } = np;
  const done = ui.done;
  const againRef = useRef<HTMLButtonElement | null>(null);
  // O foco vai ao "Novo pedido" (o botao do envio saiu da tela).
  useLayoutEffect(() => {
    againRef.current?.focus({ preventScroll: true });
  }, []);
  if (!done) return null;
  const mesa = done.channel === "mesa";
  const head = mesa
    ? t("novoPedido.mesa.code", { code: done.who }).toLocaleUpperCase()
    : [t(`novoPedido.channel.${done.channel}`).toLocaleUpperCase(), done.who].filter(Boolean).join(" · ");
  return (
    <section className="np-col npd" aria-label={t("novoPedido.done.region", { code: done.code })}>
      <div className="npd-tk">
        <b className="npd-code">{done.code}</b>
        <span>{head}</span>
        {done.brand ? <span>{done.brand}</span> : null}
        <span>{t("novoPedido.done.ticketItems", { count: done.count, total: np.money(done.totalCents) })}</span>
        <span className="npd-note" data-tone={done.tone}>
          {done.note}
        </span>
      </div>
      <h3 className="npd-t" role="status">
        <Check size={20} aria-hidden="true" />
        {mesa ? t("novoPedido.done.titleTable", { code: done.who }) : t("novoPedido.done.title")}
      </h3>
      <p className="npd-sub">{t("novoPedido.done.sub")}</p>
      <div className="npd-acts">
        <button ref={againRef} type="button" className="np-btn" data-v="primary" id="np-again" aria-keyshortcuts="N" onClick={onAgain}>
          {t("novoPedido.done.again")}
          <kbd className="npd-kbd" aria-hidden="true">
            {t("novoPedido.done.keyAgain")}
          </kbd>
        </button>
        <button type="button" className="np-btn" data-v="ghost" id="np-done-close" aria-keyshortcuts="Escape" onClick={np.act.close}>
          {t("novoPedido.done.close")}
          <kbd className="npd-kbd" aria-hidden="true">
            {t("novoPedido.sheet.esc")}
          </kbd>
        </button>
      </div>
    </section>
  );
}
