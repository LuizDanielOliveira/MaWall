import type { Fulfillment } from "../api";
import { Icon } from "../components/Icon";
import { useSegmentThumb } from "../state/segment-thumb";
import { t } from "../strings";
import { ta } from "../strings-app";

const OPTIONS: Array<{ value: Fulfillment|'TABLE'; label: string; hint: string }> = [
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
  {value:'TABLE',label:ta.table.mode,hint:ta.table.hint},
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
 *
 * A MECANICA do indicador mora em `state/segment-thumb` desde que o
 * agendamento passou a precisar do mesmo trilho no mesmo formulario. A escolha
 * em si — fieldset, legend e radios — fica ESCRITA AQUI de proposito: e o que
 * o contrato de acessibilidade prova lendo este arquivo, e delegar o
 * `type="radio"` a outro modulo deixaria a tela poder perde-lo sem nenhum
 * teste vermelho.
 */
export function FulfillmentPicker({
  value,
  available,
  disabled = false,
  blockTitle = false,
  title,
  note,
  noteCompact = false,
  onChange,
  onReselectDelivery,
  table,
  onTable,
  details,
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
  title?: string;
  /**
   * A seg-note com DADO CONCRETO no lugar da frase generica (Tela 02:
   * "Rua do Porto, 12 — Centro · pronto em 20–40 min"). Quem conhece o
   * endereco e o prazo e a tela que monta — este componente so fala o que
   * recebe; ausente, vale o hint padrao da opcao.
   */
  note?: string;
  /** One-line preview on the home; full checkout hints keep their natural height. */
  noteCompact?: boolean;
  onChange: (next: Fulfillment) => void;
  onReselectDelivery?: () => void;
  table?:{available:boolean;selected:boolean;label?:string|null;failed?:boolean};
  onTable?:()=>void;
  /** Prototipo v6: o prazo embaixo de cada opcao ("20–30 min · gratis"), so no fechamento. */
  details?: Partial<Record<Fulfillment, string>>;
}) {
  const selectedValue=table?.selected?'TABLE':value;
  // Enquanto a loja nao respondeu, oferecer so o que ja esta escolhido: piscar
  // duas opcoes e apagar uma delas meio segundo depois faz o cliente tocar na
  // que estava ali e ver o toque virar outra coisa.
  const options = OPTIONS.filter((option) =>
    option.value==='TABLE'?table?.available===true&&onTable!==undefined:available
      ? option.value === "DELIVERY"
        ? available.delivery
        : available.pickup
      : option.value === value,
  );

  // A selecao so existe se continua dentro do conjunto autoritativo. Buscar em
  // OPTIONS fazia `available={pickup:false,delivery:false}` ainda anunciar o
  // hint de retirada, exatamente quando retirada estava revogada.
  const selected = options.find((option) => option.value === selectedValue);
  // A MESA QUE NAO FOI ACHADA nao repete a instrucao (revisao de UX da R3,
  // m4): a nota "Leia o QR code da mesa para pedir." e para quem ainda nao
  // leu o QR; quem leu e falhou ja tem, logo abaixo, o aviso "Nao achamos
  // esta mesa." com a saida — duas vezes "leia o QR" seguidas era ruido.
  const showNote = !(table?.failed && selectedValue === 'TABLE');
  const { trackRef, thumbRef } = useSegmentThumb(
    options.findIndex((option) => option.value === selectedValue),
    options.length,
  );

  // Uma opcao so nao e uma escolha. O cabecalho e os dois botoes dariam ao
  // cliente a impressao de que existe outro caminho que ele nao esta vendo; a
  // frase da consequencia continua, porque ela e informacao e nao pergunta.
  // O espacamento e do CSS e nao de um estilo embutido: este componente agora
  // aparece em DOIS contextos com respiros diferentes — o topo da loja (ajuste
  // de contexto) e o fechamento (passo do formulario) — e uma margem fixa no
  // JSX vencia os dois.
  if (options.length < 2 && (selected||options.length===0)) {
    return selected && showNote ? (
      <p className={`shop-field__hint shop-fulfillment__solo${noteCompact ? ' shop-fulfillment__note--compact' : ''}`} role="status">
        <Icon name="pin" />
        {noteCompact ? <span className="shop-fulfillment__note-text" title={note ?? selected.hint}>{note ?? selected.hint}</span> : note ?? selected.hint}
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
        {title ?? t.fulfillment.title}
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
              checked={selectedValue === option.value}
              onClick={() => {
                if (option.value === "DELIVERY" && selectedValue === "DELIVERY") onReselectDelivery?.();
              }}
              onChange={() => option.value==='TABLE'?onTable?.():onChange(option.value)}
            />
            <span>{option.label}{option.value !== "TABLE" && details?.[option.value as Fulfillment] ? <small className="shop-choice__detail">{details[option.value as Fulfillment]}</small> : null}</span>
          </label>
        ))}
      </div>

      {/* A consequencia da escolha fica escrita embaixo dela, e nao dentro do
          botao: dois botoes com duas linhas de texto viram um paredao que
          ninguem le no celular. */}
      {selected && showNote ? (
        <p className={`shop-field__hint${noteCompact ? ' shop-fulfillment__note--compact' : ''}`} role="status">
          {/* O pino da seg-note do mockup: grafismo decorativo ao lado da
              consequencia — o texto continua sendo quem fala. */}
          <Icon name="pin" />
          {noteCompact ? <span className="shop-fulfillment__note-text" title={note ?? selected.hint}>{note ?? selected.hint}</span> : note ?? selected.hint}
        </p>
      ) : null}
    </fieldset>
  );
}
