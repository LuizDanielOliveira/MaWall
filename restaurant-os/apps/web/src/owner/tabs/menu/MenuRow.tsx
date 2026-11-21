/**
 * UMA LINHA DO CARDAPIO, de altura FIXA e igual para todas (7 rem): foto de
 * 88 px (sem foto, o marcador do mesmo tamanho), o nome INTEIRO em ate 3
 * linhas, o preco (ou "A partir de") embaixo e a chave de venda no canto.
 *
 * - Tocar na linha abre a folha do produto; tocar na chave liga/desliga.
 * - Pausado: foto apagada e "Pausado" em palavras.
 * - Falha da chave: a frase curta mora no lugar do preco (2 linhas no maximo).
 * - Deu certo e o servidor disse para onde foi (onda F6): a frase curta do
 *   canal ("Enviado ao iFood", "No iFood, mude pelo app") mora no mesmo lugar
 *   por uns segundos, no tom dela.
 * - Sem `product.manage`: o estado em palavras no lugar da chave.
 *
 * Memorizada por valores simples: digitar na busca nao redesenha as linhas
 * que continuam na lista.
 */
import { memo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { OwnerMenuPrice } from "../../../lib/owner-menu-model";
import type { OwnerWriteFailure } from "../../../lib/owner-price-model";
import { ProductThumb } from "../../ui/Marks";
import { Skeleton } from "../../ui/States";
import { Switch } from "../../ui/Switch";

export type MenuRowProps = {
  id: string;
  name: string;
  imageUrl: string | null;
  available: boolean;
  priceKind: OwnerMenuPrice["kind"];
  priceText: string;
  busy: boolean;
  failure: OwnerWriteFailure | null;
  /** O que foi para o canal (frase curta pronta) e o tom; `null` = nada a dizer. */
  note: string | null;
  noteTone: "ok" | "info" | "warn" | null;
  leaving: boolean;
  canManage: boolean;
  index: number;
  onOpen: (id: string) => void;
  onToggle: (id: string, next: boolean) => void;
};

export const MenuRow = memo(function MenuRow({
  id,
  name,
  imageUrl,
  available,
  priceKind,
  priceText,
  busy,
  failure,
  note,
  noteTone,
  leaving,
  canManage,
  index,
  onOpen,
  onToggle,
}: MenuRowProps) {
  const { t } = useTranslation();
  const classes = [
    "ow-mrow",
    available ? "" : "ow-mrow--off",
    leaving ? "ow-mrow--leaving" : "",
    canManage ? "" : "ow-mrow--static",
  ]
    .filter(Boolean)
    .join(" ");

  let sub;
  if (failure) {
    sub = (
      <span className="ow-mrow__sub ow-mrow__sub--fail" data-ow-message="" role="status">
        {t(`owner.menu.failure.${failure}`)}
      </span>
    );
  } else if (note) {
    sub = (
      <span className={`ow-mrow__sub ow-mrow__sub--note ow-note--${noteTone ?? "ok"}`} data-ow-message="" role="status">
        {note}
      </span>
    );
  } else if (!available && canManage) {
    // Sem a chave, o estado ja esta escrito no canto: aqui segue o preco.
    sub = <span className="ow-mrow__sub ow-mrow__sub--off">{t("owner.menu.row.paused")}</span>;
  } else if (priceKind === "pending") {
    sub = (
      <span className="ow-mrow__sub">
        <Skeleton width="6.5rem" height="0.875rem" />
      </span>
    );
  } else {
    sub = (
      <span className={priceKind === "allPaused" ? "ow-mrow__sub ow-mrow__sub--muted" : "ow-mrow__sub"}>
        {priceText}
      </span>
    );
  }

  return (
    <div className={classes} style={{ "--ow-i": Math.min(index, 8) } as CSSProperties} data-ow-product={id}>
      <button type="button" className="ow-mrow__open" onClick={() => onOpen(id)}>
        <ProductThumb src={imageUrl} size={88} label={t("owner.menu.row.noPhoto")} />
        <span className="ow-mrow__text">
          <span className="ow-mrow__name">{name}</span>
          {sub}
        </span>
      </button>
      {canManage ? (
        <span className="ow-mrow__ctl">
          <Switch
            checked={available}
            busy={busy}
            label={t("owner.menu.row.sell", { name })}
            onChange={(next) => onToggle(id, next)}
          />
        </span>
      ) : (
        <span className={available ? "ow-mrow__state" : "ow-mrow__state ow-mrow__state--off"}>
          {available ? t("owner.menu.row.onSale") : t("owner.menu.row.paused")}
        </span>
      )}
    </div>
  );
});
