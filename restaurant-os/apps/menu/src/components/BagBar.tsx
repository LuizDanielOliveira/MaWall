import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { money } from "../format";
import type { MaximumOrderState, MinimumOrderState } from "../state/menu-view";
import { prefersReducedMotion } from "../state/motion";
import { PriceTicker } from "./PriceTicker";
import { t } from "../strings";
import { ta } from "../strings-app";

/*
 * EXTRAIDO DE OrderPanel.tsx EM 29/09/2026 (Loja App v5, onda 0), SEM MUDANCA
 * DE COMPORTAMENTO. O plano (09-plan-v1 §6, Wave 0) separa a pill da sacola
 * do painel do pedido porque a v5 troca a moldura do celular: a sacola vira
 * tela (`/sacola`, D31) e a pill passa a conviver com a barra de abas do app
 * — quem redesenha a pill nao pode ter de reler as 560 linhas do painel do
 * desktop, e quem mexe no painel nao pode quebrar a pill por acidente.
 * `OrderPanel.tsx` continua reexportando `MobileOrderBar`, entao nenhum
 * import existente muda. O nome do arquivo e o da v5 (a "sacola" do app); o
 * nome do componente fica o de sempre ate a onda 2c trocar a moldura.
 */

/**
 * A PILL FLUTUANTE da sacola no celular (Onda 3) — no lugar da barra colada.
 *
 * Só existe com item na sacola — uma pill permanente comeria a última linha do
 * cardápio para dizer "R$ 0,00". Flutua a `--store-pill-inset` das bordas e
 * ACIMA da safe area do iPhone; a reserva de rodapé das quatro folhas continua
 * saindo de `--shop-bar-height`, que agora é a soma pill + inset.
 *
 * COREOGRAFIA: entra com mola na PRIMEIRA adição (spring só em entrada e só em
 * transform, como manda a lei) e SAI com a curva de saída quando a sacola
 * esvazia — e sair exige continuar montada enquanto a descida toca, que é o
 * papel do fantasma abaixo: o último conteúdo visível fica congelado pelos
 * ~200ms da despedida. Movimento reduzido desmonta na hora, sem fantasma.
 *
 * `shop-orderbar`, nao `shop-bar`: aquele nome ja pertence a barra de envio
 * do checkout no CSS antigo, e reusa-lo escondia o botao "Enviar pedido" no
 * desktop — o defeito mais caro possivel, no ultimo passo do fluxo.
 */
export function MobileOrderBar({
  count,
  subtotalCents,
  currency,
  locale,
  minimum,
  maximum,
  onOpen,
  scheduled = false,
}: {
  count: number;
  subtotalCents: number;
  currency: string;
  locale: string;
  minimum: MinimumOrderState;
  maximum?: MaximumOrderState;
  onOpen: () => void;
  scheduled?: boolean;
}) {
  /** O último conteúdo com item — o que o fantasma da saída mostra. */
  const lastVisible = useRef<{ count: number; subtotalCents: number } | null>(
    null,
  );
  if (count > 0) lastVisible.current = { count, subtotalCents };
  const [leaving, setLeaving] = useState(false);
  const bar = useRef<HTMLDivElement | null>(null);
  const previousCount = useRef(count);
  /*
   * SUPRIMIDA ENQUANTO SE DIGITA (veredito 28/08): com o teclado do celular
   * aberto o viewport visual encolhe e a pill fixa pousava literalmente
   * SOBRE o cardapio — a captura do dono. Some por classe (display none), e
   * nao por desmontar: desmontar re-tocaria a mola da entrada a cada blur.
   */
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const isField = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
    const onFocusIn = (event: FocusEvent) => {
      if (isField(event.target)) setTyping(true);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (isField(event.target)) setTyping(false);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  useEffect(() => {
    const before = previousCount.current;
    previousCount.current = count;
    if (count > 0) {
      setLeaving(false);
      return;
    }
    // Esvaziou AGORA (e não "montou vazia"): toca a saída antes de desmontar.
    if (before === 0 || prefersReducedMotion()) return;
    const duration = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--store-dur-standard",
      ),
    );
    if (!Number.isFinite(duration) || duration <= 0) return;
    setLeaving(true);
    const timer = window.setTimeout(() => setLeaving(false), duration);
    return () => window.clearTimeout(timer);
  }, [count]);

  const visible = count !== 0 || leaving;
  useLayoutEffect(() => {
    const node = bar.current;
    const root = document.documentElement;
    const measure = () => {
      const height = node?.getBoundingClientRect().height ?? 0;
      const property = "--shop-bagbar-height";
      if (height > 0) {
        const value = `${height}px`;
        if (root.style.getPropertyValue(property) !== value)
          root.style.setProperty(property, value);
      } else root.style.removeProperty(property);
    };
    measure();
    const observer =
      node && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    if (node) observer?.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--shop-bagbar-height");
    };
  }, [visible, typing]);

  if (!visible) return null;
  const shown =
    count > 0
      ? { count, subtotalCents }
      : (lastVisible.current ?? { count: 0, subtotalCents: 0 });

  return (
    <div
      ref={bar}
      className={[
        "shop-orderbar",
        leaving ? "is-leaving" : "",
        typing ? "is-suppressed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <button type="button" className="shop-orderbar__btn" onClick={onOpen}>
        <span className="shop-orderbar__summary">
          <span className="shop-orderbar__count">{shown.count}</span>
          <span className="shop-orderbar__label">
            {scheduled ? ta.home.schedule : ta.home.bag}
            {/* A pill é o único lugar do cardápio que mostra o estado da sacola
              sem abri-la. Se ela some com o teto estourado, o cliente continua
              somando itens e só descobre o limite ao tocar em Continuar. O
              fantasma da saída não mostra dica nenhuma: sacola vazia não tem
              mínimo a cobrar. */}
            {leaving ? null : maximum?.blocked ? (
              <em>
                {maximum.reason === "total"
                  ? t.cart.overTotal(
                      money(maximum.overCents, { currency, locale }),
                    )
                  : t.cart.overItems(maximum.overItems)}
              </em>
            ) : !minimum.reached ? (
              <em>
                {t.cart.minMissing(
                  money(minimum.missingCents, { currency, locale }),
                )}
              </em>
            ) : null}
          </span>
        </span>
        <strong className="shop-price">
          <PriceTicker
            value={money(shown.subtotalCents, { currency, locale })}
          />
        </strong>
      </button>
    </div>
  );
}
