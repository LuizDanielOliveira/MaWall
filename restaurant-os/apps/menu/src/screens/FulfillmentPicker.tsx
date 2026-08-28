import { useLayoutEffect, useRef } from "react";
import type { Fulfillment } from "../api";
import { Icon } from "../components/Icon";
import { prefersReducedMotion } from "../state/motion";
import { t } from "../strings";

const OPTIONS: Array<{ value: Fulfillment; label: string; hint: string }> = [
  {
    value: "PICKUP",
    label: t.fulfillment.pickup,
    hint: t.fulfillment.pickupHint,
  },
  {
    value: "DELIVERY",
    label: t.fulfillment.delivery,
    hint: t.fulfillment.deliveryHint,
  },
];

/**
 * Retirada ou entrega, antes de qualquer outra pergunta do fechamento.
 *
 * Vem ANTES do endereco e do pagamento porque e a escolha que muda as duas
 * telas seguintes: quem retira nao digita endereco, e quem recebe em casa paga
 * uma taxa que o pagamento precisa considerar. Perguntar depois obrigaria a
 * refazer o caminho.
 *
 * A FORMA e um segmented control de 48px (Onda 4): duas opcoes num trilho e UM
 * indicador que desliza por translateX — a continuidade e o que diz "e o mesmo
 * seletor, mudou de lado", o mesmo argumento do sublinhado das categorias. A
 * SEMANTICA continua a de sempre: fieldset + legend + radios nativos (o grupo,
 * as setas e o anuncio vem do navegador, de graca); o input fica invisivel e o
 * label recebe o toque, como nos complementos e no pagamento.
 */
export function FulfillmentPicker({
  value,
  available,
  disabled = false,
  blockTitle = false,
  note,
  onChange,
}: {
  value: Fulfillment;
  /** O que a loja aceita hoje. Ausente = ainda carregando o cabecalho. */
  available: { pickup: boolean; delivery: boolean } | null;
  disabled?: boolean;
  /**
   * No fechamento a legend fala a gramatica dos titulos de bloco (B-06): a
   * mesma tela nao pode ter duas vozes de titulo. No topo do cardapio segue o
   * titulo de secao de sempre.
   */
  blockTitle?: boolean;
  /**
   * A seg-note com DADO CONCRETO no lugar da frase generica (Tela 02:
   * "Rua do Porto, 12 — Centro · pronto em 20–40 min"). Quem conhece o
   * endereco e o prazo e a tela que monta — este componente so fala o que
   * recebe; ausente, vale o hint padrao da opcao.
   */
  note?: string;
  onChange: (next: Fulfillment) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLElement | null>(null);
  /** O ultimo destino do indicador — o "de onde" da proxima viagem. */
  const thumbFrom = useRef<string | null>(null);

  // Enquanto a loja nao respondeu, oferecer so o que ja esta escolhido: piscar
  // duas opcoes e apagar uma delas meio segundo depois faz o cliente tocar na
  // que estava ali e ver o toque virar outra coisa.
  const options = OPTIONS.filter((option) =>
    available
      ? option.value === "DELIVERY"
        ? available.delivery
        : available.pickup
      : option.value === value,
  );

  // A selecao so existe se continua dentro do conjunto autoritativo. Buscar em
  // OPTIONS fazia `available={pickup:false,delivery:false}` ainda anunciar o
  // hint de retirada, exatamente quando retirada estava revogada.
  const selected = options.find((option) => option.value === value);
  const selectedIndex = options.findIndex((option) => option.value === value);

  /*
   * O indicador viaja por WAAPI, no MESMO padrao do sublinhado da Onda 2:
   * duracao e curva lidas DOS TOKENS na hora (`--store-dur-standard` +
   * `--store-ease-spring` — spring so em entrada e so em transform, e chegar
   * ao lado escolhido e uma entrada), `prefersReducedMotion()` consultado no
   * momento da troca — quem pediu movimento reduzido ve o indicador TROCAR de
   * lado, nao viajar. Layout effect, e nao effect: o primeiro posicionamento
   * precisa acontecer antes da pintura para o indicador nao piscar ausente.
   */
  useLayoutEffect(() => {
    const track = trackRef.current;
    const thumb = thumbRef.current;
    // No colapso para frase unica o trilho nem monta.
    if (!track || !thumb) return;
    if (selectedIndex < 0) {
      // Valor fora do conjunto autoritativo: sem selecao nao ha indicador —
      // e ele esquece o "de onde" para nao reaparecer viajando.
      thumb.style.opacity = "0";
      thumbFrom.current = null;
      return;
    }
    const next = `translateX(${selectedIndex * 100}%)`;
    const previous = thumbFrom.current;
    thumb.style.opacity = "1";
    thumb.style.transform = next;
    thumbFrom.current = next;
    if (!previous || previous === next || prefersReducedMotion()) return;
    if (typeof thumb.animate !== "function") return;
    const styles = getComputedStyle(track);
    const duration = Number.parseFloat(
      styles.getPropertyValue("--store-dur-standard"),
    );
    const easing = styles.getPropertyValue("--store-ease-spring").trim();
    // Sem token legivel nao ha numero inventado: o indicador apenas troca.
    if (!Number.isFinite(duration) || duration <= 0 || !easing) return;
    thumb.animate([{ transform: previous }, { transform: next }], {
      duration,
      easing,
    });
  }, [selectedIndex, options.length]);

  // Uma opcao so nao e uma escolha. O cabecalho e os dois botoes dariam ao
  // cliente a impressao de que existe outro caminho que ele nao esta vendo; a
  // frase da consequencia continua, porque ela e informacao e nao pergunta.
  // O espacamento e do CSS e nao de um estilo embutido: este componente agora
  // aparece em DOIS contextos com respiros diferentes — o topo da loja (ajuste
  // de contexto) e o fechamento (passo do formulario) — e uma margem fixa no
  // JSX vencia os dois.
  if (options.length < 2) {
    return selected ? (
      <p className="shop-field__hint shop-fulfillment__solo" role="status">
        <Icon name="pin" />
        {note ?? selected.hint}
      </p>
    ) : null;
  }

  return (
    <fieldset className="shop-fulfillment" disabled={disabled}>
      <legend
        className={blockTitle ? "shop-co__blocktitle" : "shop-section__title"}
      >
        {/* O icone saiu (Onda Paridade): o titulo de bloco do mockup fala com
            o TRACO de marca, e dois ornamentos antes da mesma palavra e ruido. */}
        {t.fulfillment.title}
      </legend>

      <div className="shop-segment" ref={trackRef}>
        {/* O estado escolhido ja esta nos radios; o indicador e so o
            movimento, e leitor de tela nao precisa ouvi-lo. */}
        <i className="shop-segment__thumb" aria-hidden="true" ref={thumbRef} />
        {options.map((option) => (
          <label key={option.value} className="shop-choice">
            <input
              type="radio"
              name="fulfillment"
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>

      {/* A consequencia da escolha fica escrita embaixo dela, e nao dentro do
          botao: dois botoes com duas linhas de texto viram um paredao que
          ninguem le no celular. */}
      {selected ? (
        <p className="shop-field__hint" role="status">
          {/* O pino da seg-note do mockup: grafismo decorativo ao lado da
              consequencia — o texto continua sendo quem fala. */}
          <Icon name="pin" />
          {note ?? selected.hint}
        </p>
      ) : null}
    </fieldset>
  );
}
