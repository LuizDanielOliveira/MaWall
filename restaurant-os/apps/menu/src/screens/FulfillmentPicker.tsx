import type { Fulfillment } from '../api';
import { t } from '../strings';

const OPTIONS: Array<{ value: Fulfillment; label: string; hint: string }> = [
  { value: 'PICKUP', label: t.fulfillment.pickup, hint: t.fulfillment.pickupHint },
  {
    value: 'DELIVERY',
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
 */
export function FulfillmentPicker({
  value,
  available,
  onChange,
}: {
  value: Fulfillment;
  /** O que a loja aceita hoje. Ausente = ainda carregando o cabecalho. */
  available: { pickup: boolean; delivery: boolean } | null;
  onChange: (next: Fulfillment) => void;
}) {
  // Enquanto a loja nao respondeu, oferecer so o que ja esta escolhido: piscar
  // duas opcoes e apagar uma delas meio segundo depois faz o cliente tocar na
  // que estava ali e ver o toque virar outra coisa.
  const options = OPTIONS.filter((option) =>
    available
      ? option.value === 'DELIVERY'
        ? available.delivery
        : available.pickup
      : option.value === value,
  );

  const selected = OPTIONS.find((option) => option.value === value);

  // Uma opcao so nao e uma escolha. O cabecalho e os dois botoes dariam ao
  // cliente a impressao de que existe outro caminho que ele nao esta vendo; a
  // frase da consequencia continua, porque ela e informacao e nao pergunta.
  if (options.length < 2) {
    return selected ? (
      <p
        className="shop-field__hint"
        role="status"
        style={{ marginTop: '1.75rem' }}
      >
        {selected.hint}
      </p>
    ) : null;
  }

  return (
    <div style={{ marginTop: '1.75rem' }}>
      <h2 className="shop-section__title">{t.fulfillment.title}</h2>

      <div
        role="radiogroup"
        aria-label={t.fulfillment.title}
        className="shop-choices"
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            className="shop-choice"
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {/* A consequencia da escolha fica escrita embaixo dela, e nao dentro do
          botao: dois botoes com duas linhas de texto viram um paredao que
          ninguem le no celular. */}
      {selected ? (
        <p className="shop-field__hint" role="status">
          {selected.hint}
        </p>
      ) : null}
    </div>
  );
}
