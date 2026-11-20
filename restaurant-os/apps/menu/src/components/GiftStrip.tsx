import { money } from "../format";
import { useShopShell } from "../state/shop-shell";
import { tv } from "../strings-home";
import { Icon } from "./Icon";

/**
 * A FAIXA "PRESENTE DA CASA" (prototipo v6, `.gift`) — no lugar do pop-up de
 * boas-vindas.
 *
 * O MESMO CUPOM, A MESMA REGRA, OUTRA FORMA. O codigo e o de
 * `store.welcomeCoupon`, e "Pegar" faz o que o "Usar este cupom" do pop-up
 * fazia: `setCouponCode(codigo)` — o desconto continua sendo conferido no
 * fechamento, pelo servidor. Quem decide SE a faixa aparece e quem decidia se o
 * pop-up aparecia (o App, com `welcomeCouponVerdict`: visitante ve; conta que ja
 * usou nao ve) — por isso ela so desenha com `visible`.
 *
 * O CARTAO NAO MUDA DE TAMANHO AO TOCAR (regra do dono): o botao tem largura
 * FIXA (`shop-home-v6.css`), e "Pegar" e "Pego" moram os dois dentro dele
 * o tempo todo — so um aparece. Nada no cartao depende da largura do rotulo.
 */
export function GiftStrip({ visible = false, onTake }: { visible?: boolean; /** O App marca o presente como usado neste aparelho (o "dismiss" do pop-up). */ onTake?: () => void }) {
  const { store, couponCode, setCouponCode } = useShopShell();
  const coupon = store?.welcomeCoupon;
  if (!visible || !store || !coupon || !store.capabilities.coupon) return null;
  const amount = coupon.percentOff ? `${coupon.percentOff}%` : coupon.amountOffCents ? money(coupon.amountOffCents, store) : null;
  if (!amount) return null;
  const taken = couponCode === coupon.code;
  // "1º pedido · mín. R$ 60,00", sem quebra por dentro de cada condicao.
  const terms = [
    coupon.firstOrderOnly ? tv.giftFirst : "",
    coupon.minSubtotalCents > 0 ? tv.giftMinimum(money(coupon.minSubtotalCents, store).replace(/,00$/, "")) : "",
  ].filter(Boolean).map((term) => term.replace(/ /g, "\u00a0")).join(" · ");
  return <section className={taken ? "shop-gift is-on" : "shop-gift"} aria-label={tv.giftTitle}>
    <span className="shop-gift__big" data-amount={!coupon.percentOff || undefined}>{amount}{coupon.percentOff ? <small>OFF</small> : null}</span>
    <span className="shop-gift__text"><strong>{tv.giftTitle}</strong>{terms ? <span>{terms}</span> : null}</span>
    <button type="button" className="shop-gift__take" aria-pressed={taken} onClick={() => { if (taken) return; setCouponCode(coupon.code); onTake?.(); }}>
      <span className="shop-gift__label" aria-hidden={taken}>{tv.giftTake}</span>
      <span className="shop-gift__label is-done" aria-hidden={!taken}><Icon name="check" />{tv.giftTaken}</span>
    </button>
    <span className="shop-sr" role="status">{taken ? tv.giftDone : ""}</span>
  </section>;
}
