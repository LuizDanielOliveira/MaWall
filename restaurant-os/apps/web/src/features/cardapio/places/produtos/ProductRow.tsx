import { Camera, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KitchenStation, Product } from "../../../../lib/api";
import type { CardapioActions } from "../../hooks/use-cardapio-actions";
import type { ProductView } from "../../hooks/use-cardapio-data";
import { useRowTexts } from "../../hooks/use-row-texts";
import { formatMoney } from "../../model/dinheiro";
import { MoneyField } from "../../ui/MoneyField";
import { Switch } from "../../ui/Switch";

/*
 * UMA LINHA DE PRODUTO, num molde unico de altura igual: foto, bloco de texto
 * (nome em ate 2 linhas e UMA linha de apoio, onde o aviso tambem mora),
 * preco, estado (controle em cima, nota embaixo num lugar que existe mesmo
 * vazio) e seta, em colunas de largura fixa (preco e chave no mesmo x em
 * todas as linhas). Quem gerencia o cardapio muda o preco na linha e
 * liga/desliga a venda na chave; quem so ve, le.
 * Comentario sem acento (catraca de i18n).
 */

export function ProductPhoto({ product, size = "row" }: { product: Product; size?: "row" | "card" }) {
  const { t } = useTranslation();
  if (product.imageUrl)
    return (
      <span className={`cdp-ph cdp-ph--${size}`}>
        <img src={product.imageUrl} alt="" loading="lazy" decoding="async" />
      </span>
    );
  return (
    <span className={`cdp-ph cdp-ph--${size} is-empty`}>
      <Camera aria-hidden="true" />
      {size === "card" && <span>{t("cardapio.row.noPhoto")}</span>}
    </span>
  );
}

/**
 * A linha de apoio: as partes ("Cozinha · 14 sabores") e, na mesma linha, o
 * que falta e o motivo do bloqueio. Sempre existe (lugar reservado).
 */
export function SubLine({
  parts,
  missing = null,
  reason = null,
}: {
  parts: readonly string[];
  missing?: string | null;
  reason?: string | null;
}) {
  return (
    <small className="cdp-sub">
      {parts.map((part, index) => (
        <span key={index}>{part}</span>
      ))}
      {missing && <span className="is-miss">{missing}</span>}
      {reason && <span className="is-warn">{reason}</span>}
    </small>
  );
}

function PriceCell({
  product,
  view,
  actions,
}: {
  product: Product;
  view: ProductView | undefined;
  actions: CardapioActions | null;
}) {
  const { t } = useTranslation();
  if (!(product.priceCents > 0) && view?.fromPrice)
    return (
      <span className="cdp-pr">
        <small>{t("cardapio.row.from")}</small>
        <b>{formatMoney(view.fromPrice)}</b>
      </span>
    );
  if (actions?.enabled)
    return (
      <MoneyField
        value={product.priceCents}
        label={t("cardapio.produtos.priceLabel", { name: product.name })}
        error={actions.errorOf(product.id, "price")}
        busy={actions.isPending(product.id)}
        refuseZero
        flow
        onCommit={(cents) => actions.setPrice(product, cents)}
      />
    );
  return (
    <span className="cdp-pr">
      <b className={product.priceCents > 0 ? undefined : "is-none"}>
        {product.priceCents > 0 ? formatMoney(product.priceCents) : t("cardapio.row.noPrice")}
      </b>
    </span>
  );
}

/**
 * O lugar da nota sob o controle: existe sempre (vazio, guarda a altura).
 * O erro de gravacao tem prioridade sobre a nota.
 */
export function StateNote({ note, warn = false, error }: { note: string | null; warn?: boolean; error: string | null }) {
  if (error)
    return (
      <small className="cdp-st-n cdp-err" role="alert">
        {error}
      </small>
    );
  return <small className={`cdp-st-n${warn ? " is-warn" : ""}`}>{note}</small>;
}

function StateCell({ product, actions }: { product: Product; actions: CardapioActions | null }) {
  const { t } = useTranslation();
  const busy = actions?.isPending(product.id) ?? false;
  if (!product.isActive) {
    const error = actions?.errorOf(product.id, "active") ?? null;
    // Fora do cardapio: quem gerencia ve o botao de por de volta no lugar do
    // controle e o estado na nota; quem so ve, le o selo.
    if (actions?.enabled)
      return (
        <>
          <button
            type="button"
            className="cdp-link"
            disabled={busy}
            onClick={() => void actions.setActive(product, true)}
          >
            {t("cardapio.produtos.putBack")}
          </button>
          <StateNote note={t("cardapio.state.offMenu")} warn error={error} />
        </>
      );
    return (
      <>
        <span className="cdp-tag is-warn">{t("cardapio.state.offMenu")}</span>
        <StateNote note={null} error={error} />
      </>
    );
  }
  const on = product.isAvailable;
  return (
    <>
      {actions?.enabled ? (
        <Switch
          checked={on}
          text={t(on ? "cardapio.state.selling" : "cardapio.state.paused")}
          label={t(on ? "cardapio.produtos.switchOn" : "cardapio.produtos.switchOff", { name: product.name })}
          busy={busy}
          onChange={(next) => void actions.setAvailability(product, next)}
        />
      ) : (
        <span className={`cdp-state ${on ? "is-on" : "is-off"}`}>
          {t(on ? "cardapio.state.selling" : "cardapio.state.paused")}
        </span>
      )}
      <StateNote
        note={on ? null : t("cardapio.state.backWhenOn")}
        error={actions?.errorOf(product.id, "availability") ?? null}
      />
    </>
  );
}

/** A caixa de marcar (linha, cartao ou categoria), com alvo de 3rem. */
export function CheckBox({
  checked,
  mixed = false,
  label,
  onChange,
}: {
  checked: boolean;
  mixed?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="cdp-ck">
      <input
        type="checkbox"
        checked={checked}
        aria-label={label}
        aria-checked={mixed ? "mixed" : checked}
        ref={(node) => {
          if (node) node.indeterminate = mixed;
        }}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function ProductRow({
  product,
  view,
  stations,
  actions,
  selected = false,
  flash = false,
  onSelect,
  onOpen,
}: {
  product: Product;
  view: ProductView | undefined;
  stations: readonly KitchenStation[];
  actions: CardapioActions | null;
  selected?: boolean;
  /** Recem-salva na pagina do produto: pisca uma vez ao voltar. */
  flash?: boolean;
  onSelect?: (next: boolean) => void;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const texts = useRowTexts(product, view, stations);
  return (
    <div
      className={`cdp-row${onSelect ? " has-ck" : ""}${onOpen ? " has-go" : ""}${view?.off ? " is-off" : ""}${selected ? " is-sel" : ""}${flash ? " is-flash" : ""}`}
      data-product={product.id}
      data-flip-id={product.id}
    >
      {onSelect && (
        <CheckBox checked={selected} label={t("cardapio.bulk.mark", { name: product.name })} onChange={onSelect} />
      )}
      <ProductPhoto product={product} />
      <div className="cdp-nm">
        {onOpen ? (
          <button type="button" className="cdp-nm-b" onClick={onOpen}>
            {product.name}
          </button>
        ) : (
          <b>{product.name}</b>
        )}
        <SubLine parts={texts.sub} missing={texts.missing} reason={texts.reason} />
      </div>
      <div className="cdp-price">
        <PriceCell product={product} view={view} actions={actions} />
      </div>
      <div className="cdp-st">
        <StateCell product={product} actions={actions} />
      </div>
      {onOpen && (
        <button
          type="button"
          className="cdp-btn is-icon is-ghost cdp-go"
          aria-label={t("cardapio.produtos.open", { name: product.name })}
          onClick={onOpen}
        >
          <ChevronRight aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
