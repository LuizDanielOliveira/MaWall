import { useMemo, useState } from "react";
import { money } from "../format";
import { partyPlans, type PartyKey, type PartyPlan } from "../state/party-plan";
import type { MenuCategory, MenuItem, Store } from "../api";
import { tv } from "../strings-home";
import { tq } from "../strings-party";
import { Icon } from "./Icon";

/**
 * "PARA QUANTAS PESSOAS?" (prototipo v7, `.qtos`).
 *
 * Quatro botoes; o toque abre a sugestao da casa (fotos, fatias, preco) e a
 * sugestao inteira e um botao que leva para o produto. Tocar de novo no mesmo
 * tamanho fecha. A regra de QUAL pedido sugerir mora em `state/party-plan.ts`,
 * pura e testada; aqui so o desenho. Sem pelo menos duas sugestoes possiveis no
 * cardapio, nada aparece.
 */
function label(key: PartyKey): string {
  return key === "1" ? tq.partyOne : key === "2" ? tq.partyTwo : key === "4" ? tq.partyFour : tq.partySix;
}

function titleOf(plan: PartyPlan): string {
  return plan.kind === "small" ? tq.partySmall : plan.kind === "half" ? tq.partyHalf : plan.kind === "combo" ? plan.comboName ?? "" : tq.partyComboSweet;
}

function detailOf(plan: PartyPlan): string {
  const tail = plan.kind === "small" ? tq.partySmallHint : plan.kind === "half" ? tq.partyHalfHint : plan.kind === "combo" ? (plan.ranked ? tq.partyComboRanked : tq.partyComboHint) : tq.partySweetHint;
  return plan.slices ? `${tq.partySlices(plan.slices)} · ${tail}` : tail.charAt(0).toUpperCase() + tail.slice(1);
}

function ctaOf(plan: PartyPlan): string {
  return plan.kind === "small" ? tq.partySmallGo : plan.kind === "half" ? tq.partyHalfGo : plan.kind === "combo" ? tq.partyComboGo : tq.partySweetGo;
}

export function PartySuggest({ categories, store, disabled = false, onPick }: {
  categories: readonly MenuCategory[] | null;
  store: Store;
  disabled?: boolean;
  onPick: (item: MenuItem) => void;
}) {
  const plans = useMemo(() => partyPlans(categories), [categories]);
  const [picked, setPicked] = useState<PartyKey | null>(null);
  if (!plans.length) return null;
  const plan = plans.find((entry) => entry.key === picked) ?? null;
  return <section className="shop-party" aria-label={tq.partyAria}>
    <div className="shop-party__head"><strong>{tq.partyTitle}</strong><span>{tq.partySub}</span></div>
    <div className="shop-party__chips" role="group" aria-label={tq.partyTitle} style={{ ["--n" as string]: String(plans.length) }}>
      {plans.map((entry) => <button key={entry.key} type="button" aria-pressed={picked === entry.key} onClick={() => setPicked(picked === entry.key ? null : entry.key)}>{label(entry.key)}</button>)}
    </div>
    {plan ? <button key={plan.key} type="button" className="shop-party__plan" disabled={disabled} onClick={() => onPick(plan.target)}>
      <span className="shop-party__imgs" data-count={plan.images.length} aria-hidden="true">{plan.images.map((src, index) => <img key={src + index} src={src} alt="" loading="lazy" decoding="async" style={{ ["--j" as string]: String(index) }} />)}</span>
      <span className="shop-party__text">
        <strong>{titleOf(plan)}</strong>
        <span>{detailOf(plan)}</span>
        <span className="shop-party__price">{plan.from ? `${tv.fromLabel} ` : ""}{plan.wasCents ? <><s>{money(plan.wasCents, store)}</s>{" "}</> : null}<b>{money(plan.priceCents, store)}</b></span>
      </span>
      <span className="shop-party__go">{ctaOf(plan)}<Icon name="chevron-right" /></span>
    </button> : null}
  </section>;
}
