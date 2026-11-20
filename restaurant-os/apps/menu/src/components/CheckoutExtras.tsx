import type { ReactNode } from "react";
import { tx } from "../strings-checkout";
import { Icon, type IconName } from "./Icon";
import { Sheet } from "./Sheet";

/*
 * "QUER INCLUIR ALGO?" (fechamento por etapas, desenho aprovado em 20/11/2026): cupom, CPF na nota
 * e recado sao tres linhas iguais. Tocar abre uma folha com UM campo; a tela de revisao nunca se
 * deforma. Vazia, a linha convida ("Adicionar"); preenchida, mostra o valor.
 */
export function ExtraRow({ icon, label, value, disabled, onOpen }: {
  icon: IconName; label: string; value: string | null; disabled: boolean; onOpen: () => void;
}) {
  return (
    <button type="button" className="shop-checkout-extras__row" data-set={value ? "true" : undefined} disabled={disabled} onClick={onOpen}>
      <span className="shop-checkout-extras__ico" aria-hidden="true"><Icon name={value ? "check" : icon} /></span>
      <span className="shop-checkout-extras__text"><strong>{label}</strong>{value ? <small>{value}</small> : null}</span>
      <span className="shop-checkout-extras__end">
        {value ? <span className="shop-sr">{tx.steps.change}</span> : tx.steps.add}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.6 6l6 6-6 6" /></svg>
      </span>
    </button>
  );
}

/**
 * A folha de um campo. Mora DENTRO do formulario do fechamento, entao Enter num campo de texto nao
 * pode enviar o pedido: aqui ele vale "Salvar".
 */
export function ExtraSheet({ title, subtitle, filled, onSave, onRemove, onClose, children }: {
  title: string; subtitle?: string; filled: boolean; onSave: () => void; onRemove: () => void; onClose: () => void; children: ReactNode;
}) {
  return (
    <Sheet title={title} subtitle={subtitle} onClose={onClose} footer={
      <div className="shop-checkout-extras__actions">
        {filled ? <button type="button" className="shop-btn shop-btn--ghost" onClick={onRemove}>{tx.steps.remove}</button> : null}
        <button type="button" className="shop-btn shop-btn--primary" onClick={onSave}>{tx.steps.save}</button>
      </div>}>
      <div className="shop-checkout-extras__field" onKeyDown={(event) => {
        if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") { event.preventDefault(); onSave(); }
      }}>{children}</div>
    </Sheet>
  );
}

/** O bloco do cupom mora na pagina (avisos) ou numa folha (digitar o codigo), sem duplicar o JSX. */
export function CouponPlace({ sheet, onClose, children }: { sheet: boolean; onClose: () => void; children: ReactNode }) {
  if (!sheet) return <>{children}</>;
  return (
    <Sheet title={tx.steps.coupon} onClose={onClose}>
      <div className="shop-checkout-extras__field" onKeyDown={(event) => {
        if (event.key !== "Enter" || (event.target as HTMLElement).tagName !== "INPUT") return;
        event.preventDefault();
        event.currentTarget.querySelector<HTMLButtonElement>(".shop-co__coupon button")?.click();
      }}>{children}</div>
    </Sheet>
  );
}
