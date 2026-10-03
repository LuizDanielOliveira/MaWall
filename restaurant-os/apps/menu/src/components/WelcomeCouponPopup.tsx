import { money } from "../format";
import { apiCatalog } from "../api-catalog";
import { couponIneligibility } from "../state/public-coupons";
import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { initialsOf } from "../state/menu-view";
import { Sheet } from "./Sheet";

/**
 * O POP-UP AINDA VALE PARA QUEM ESTA LOGADO? (R3, UX m6)
 *
 * O cupom de boas-vindas e quase sempre "so no 1º pedido". A conta que ja
 * pediu via o presente ao abrir a loja, tocava "Usar este cupom" e so no
 * fechamento lia "esta conta ja fez pedido aqui": a loja prometeu e voltou
 * atras. A lista de cupons lida COM a conta ja diz, por cupom, se ele ainda
 * vale (`eligibility`) — a mesma leitura da aba Cupons, sem rota nova.
 *
 *   - `show`: visitante, ou a conta ainda pode usar (ou a lista nao traz o
 *     codigo: sem prova de que nao vale, fica o comportamento de antes);
 *   - `used`: 1º pedido ja feito ou limite batido — o App marca como visto e
 *     o pop-up nunca pinta;
 *   - `unknown`: falha ou mais de 2 s sem resposta — nao mostra nesta visita.
 *     Melhor perder o pop-up uma vez que prometer um cupom que nao vale.
 *
 * Mora no pedaco do pop-up, nao na entrada: so quem tem cupom de boas-vindas
 * e conta paga estes bytes, e o pedaco ja foi buscado antes de o App decidir.
 */
export async function welcomeCouponVerdict(
  slug: string,
  token: string | null,
  code: string,
  timeoutMs = 2_000,
): Promise<"show" | "used" | "unknown"> {
  if (!token) return "show";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { coupons } = await apiCatalog.couponsForAccount(slug, token, { signal: controller.signal });
    const coupon = coupons.find((item) => item.code === code);
    return coupon && couponIneligibility(coupon) ? "used" : "show";
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}

export function WelcomeCouponPopup({ dismiss }: { dismiss: () => void }) {
  const { store, setCouponCode, toast } = useShopShell();
  const coupon = store?.welcomeCoupon;
  if (!store || !coupon || !store.capabilities.coupon) return null;
  const discount = coupon.percentOff ? `${coupon.percentOff}%` : coupon.amountOffCents ? money(coupon.amountOffCents, store) : null;
  /*
   * O CODIGO NA PROPRIA LINHA E AS CONDICOES NUMA FRASE SO (pedido do dono,
   * 03/10/2026: "ta muito apertado a mensagem"). Na coluna a direita do
   * codigo as condicoes eram espremidas — cinco linhas no ar, e a 320 px a
   * coluna caia torta para baixo. Agora: rotulo, codigo grande e uma linha
   * "mínimo R$ 20,00 · 1º pedido · até 31/10" com a largura inteira do cupom
   * (no maximo duas linhas, medido pelo gate). "1º pedido" so entra quando o
   * titulo escrito pela loja nao diz isso: o titulo e texto livre do
   * cadastro, e a regra (`firstOrderOnly`) e do servidor.
   *
   * CADA CONDICAO NAO QUEBRA POR DENTRO (revisao de UX da R3, m5): com as tres
   * condicoes, a linha quebrava dentro de uma delas ("vale até" / "31/10"
   * sozinho). Os espacos DENTRO de cada condicao viram espaco sem quebra, e o
   * " · " entre elas fica com espacos comuns — so ali a linha pode virar.
   */
  const terms = [
    coupon.minSubtotalCents > 0 ? ta.welcome.minimumShort(money(coupon.minSubtotalCents, store)) : "",
    coupon.firstOrderOnly && !/primeir|1º/i.test(coupon.headline) ? ta.welcome.first : "",
    coupon.endsAt ? ta.welcome.endsShort(new Intl.DateTimeFormat(store.locale, { timeZone: store.timezone, day: "2-digit", month: "2-digit" }).format(new Date(coupon.endsAt))) : "",
  ].filter(Boolean).map((term) => term.replace(/ /g, "\u00a0")).join(" · ");
  return <Sheet title={ta.welcome.title} onClose={dismiss}>
    <div className="shop-welcome"><div className="shop-welcome__hero">
      <span className="shop-welcome__eyebrow">{ta.welcome.gift}</span>
      {discount ? <strong className="shop-welcome__discount" data-amount={!coupon.percentOff || undefined}>{discount}<small>{ta.welcome.off}</small></strong> : null}
      <h3>{coupon.headline}</h3><span className="shop-welcome__watermark" aria-hidden="true">{initialsOf(store.name).slice(0, 1)}</span>
    </div><div className="shop-welcome__body"><div className="shop-welcome__ticket">
      <small>{ta.welcome.code}</small><strong className="shop-welcome__code">{coupon.code}</strong>
      {terms ? <p className="shop-welcome__terms">{terms}</p> : null}
      </div>
      <button type="button" className="shop-action" onClick={() => { setCouponCode(coupon.code); dismiss(); toast("ok", ta.welcome.copied); }}>{ta.welcome.use}</button>
      <button type="button" className="shop-welcome__later" onClick={dismiss}>{ta.welcome.later}</button>
    </div></div>
  </Sheet>;
}
