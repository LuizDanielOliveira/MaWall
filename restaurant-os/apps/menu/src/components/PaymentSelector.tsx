import { Fragment, type ReactNode } from 'react';
import type { PaymentIntent } from '../api';
import { MAX_MONEY_INPUT_CENTS, money, parseMoney } from '../format';
import { changeSuggestions } from '../state/change-suggestions';
import { paymentCardsFor, type PaymentPolicy } from '../state/online-payment';
import { t } from '../strings';
import { tx } from '../strings-checkout';

/**
 * COMO O CLIENTE VAI PAGAR.
 *
 * Cards de seleção, não botões iguais. A diferença importa: "Dinheiro" e
 * "Cartão na entrega" não são a mesma decisão — um exige pensar em troco, o
 * outro não exige nada — e botões idênticos escondem isso.
 *
 * QUAIS FORMAS APARECEM É DECISÃO DA LOJA, não desta tela. Três delas pagam na
 * entrega ou na retirada e existem sempre; o Pix dentro do site só existe onde
 * a filial habilitou, e vira a única quando ela exige pré-pagamento acima de um
 * valor. A regra inteira mora em `state/online-payment.ts` — pura e testada,
 * porque mostrar um pagamento online que o servidor vai recusar faz o cliente
 * achar que resolveu o pagamento quando não resolveu.
 */

export function PaymentSelector({
  value,
  onChange,
  pickup,
  online,
  currency,
  locale,
  disabled = false,
  expansion,
  expansionError = false,
}: {
  value: PaymentIntent | null;
  onChange: (intent: PaymentIntent) => void;
  pickup: boolean;
  online: PaymentPolicy;
  currency: string;
  locale: string;
  disabled?: boolean;
  /**
   * O QUE SE ABRE SOB O CARD ESCOLHIDO — troco no dinheiro, formulário no
   * cartão online, explicação no Pix. Vem pronto do checkout (que é quem tem o
   * estado de troco e a ref do cartão); este componente só decide ONDE ele
   * aparece: colado no card selecionado, e não no fim da lista — a pergunta
   * nasce embaixo da resposta que a causou.
   */
  expansion?: ReactNode;
  /**
   * O card selecionado está em ERRO (o troco não fecha, por exemplo): a borda
   * fica de perigo e a mensagem — que mora dentro do `expansion` — aparece SOB
   * o card, onde o olho já está.
   */
  expansionError?: boolean;
  /*
   * Sem `experience` desde a nota N1 da revisao final de pagamento da R4: o
   * unico lugar que monta esta lista (o checkout) sempre o passava, entao os
   * titulos de grupo ("Pague pelo site", "Pague na entrega" ou "na retirada")
   * sempre apareciam para o cliente. O ramo sem eles era codigo que nenhum
   * cliente alcancava, e o corte paga os bytes da saida "Corrigir dados" sem
   * subir o teto de JS da loja (o mesmo caminho da R4 no `CardPaymentForm`).
   */
}) {
  // A lista vem PRONTA do módulo puro: este componente não descreve cartão
  // nenhum, e é isso que faz o conjunto de formas de pagamento ser provável por
  // comando numa loja que não tem renderizador de DOM nos testes.
  const options = paymentCardsFor(online, pickup);
  /*
   * AS FORMAS QUE O VALOR APAGOU, mostradas como INDISPONÍVEIS em vez de
   * sumirem. Quem sempre pagou em dinheiro nesta loja precisa VER que a forma
   * existe e por que não vale agora — a lista encolhendo em silêncio se lê
   * como "a página quebrou". A lista nasce do MESMO módulo puro, com a
   * exigência de pré-pagamento desligada, menos o que já está ativo: nenhuma
   * forma é descrita aqui dentro.
   */
  // Os grupos ("Pague pelo site", "Pague na entrega"): formas vizinhas do mesmo lado ficam juntas.
  const sets: Array<typeof options> = [];
  for (const option of options) {
    const last = sets[sets.length - 1];
    if (last && last[0].intent.endsWith('_ONLINE') === option.intent.endsWith('_ONLINE')) last.push(option);
    else sets.push([option]);
  }
  const unavailable = online.mandatory
    ? paymentCardsFor({ ...online, mandatory: false }, pickup).filter(
        (option) => !options.some((live) => live.intent === option.intent),
      )
    : [];

  return (
    <fieldset className="shop-pay shop-pay--compact">
      {/* O `fieldset` PRECISA de `legend` para o leitor de tela agrupar os
          radios, mas a seção do checkout já mostra o mesmo título logo acima —
          e os dois juntos apareciam como "Como você vai pagar" duas vezes.
          Fica só para quem ouve. */}
      <legend className="shop-sr">{t.payment.title}</legend>
      {options.length === 0 ? (
        <div className="shop-note" role="status">
          <strong>{t.payment.noneAvailable}</strong>
          <p>{t.payment.noneAvailableHint}</p>
        </div>
      ) : null}

      {/* UMA FRASE, e antes dos cards: sem ela o cliente que já pagava em
          dinheiro nesta loja abre o checkout, não encontra a opção e conclui
          que a página quebrou. */}
      {online.mandatory ? (
        <p className="shop-note" role="note">
          {t.payment.prepayRequired(
            money(online.thresholdCents, { currency, locale }),
          )}
        </p>
      ) : null}

      <div className="shop-pay__grid">
        {sets.map((set) => <Fragment key={set[0].intent}>
          <p className="shop-pay__group">{set[0].intent.endsWith('_ONLINE') ? tx.payment.online : pickup ? tx.payment.pickup : tx.payment.delivery}</p>
          <div className="shop-pay__set">{set.map((option) => {
          const selected = value === option.intent;
          // Parcelamento ajuda a escolher a forma; os outros detalhes só
          // precisam aparecer depois da escolha, junto dos campos necessários.
          // Parcelamento ajuda a escolher a forma; os outros detalhes só
          // precisam aparecer depois da escolha, junto dos campos necessários.
          const showHint = selected || (
            option.glyph === 'card-online' &&
            (online.card?.maxInstallments ?? 1) > 1
          );
          return (
            <Fragment key={option.intent}>
              <label
                className={[
                  'shop-pay__card',
                  selected ? 'is-on' : '',
                  selected && expansionError ? 'is-error' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <input
                  type="radio"
                  name="payment"
                  value={option.intent}
                  checked={selected}
                  disabled={disabled}
                  onChange={() => onChange(option.intent)}
                />
                <Glyph kind={option.glyph} />
                <span className="shop-pay__text">
                  <strong>{option.label}</strong>
                  {showHint ? <em>{option.hint}</em> : null}
                </span>
                <span className="shop-pay__tick" aria-hidden="true" />
              </label>
              {selected && expansion ? (
                <div className="shop-pay__expand">{expansion}</div>
              ) : null}
            </Fragment>
          );
          })}</div>
        </Fragment>)}

        {/* Indisponível NÃO é interativo: é um `div` sem input, apagado, com o
            motivo em legenda. Um `disabled` clicável-com-cara-de-vivo é a
            afordância que mente — o defeito que o gate existe para caçar. */}
        {unavailable.map((option) => (
          <div key={option.intent} className="shop-pay__card is-off">
            <Glyph kind={option.glyph} />
            <span className="shop-pay__text">
              <strong>{option.label}</strong>
              <em>
                {t.payment.onDeliveryUnavailable(
                  money(online.thresholdCents, { currency, locale }),
                )}
              </em>
            </span>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * TROCO — só aparece depois de escolher dinheiro.
 *
 * Revelação progressiva de verdade: perguntar de troco antes de saber a forma
 * de pagamento é o tipo de campo que faz um checkout curto parecer longo.
 *
 * O valor digitado é comparado com o total e com o teto da filial
 * (`maxChangeCents`). As duas checagens existem no servidor; repeti-las aqui é
 * o que evita o cliente descobrir a recusa só depois de enviar.
 */
export function CashChangeField({
  totalCents,
  maxChangeCents,
  currency,
  locale,
  needsChange,
  tendered,
  onNeedsChange,
  onTendered,
  error,
  revealError = false,
  disabled = false,
}: {
  totalCents: number;
  maxChangeCents: number;
  currency: string;
  locale: string;
  needsChange: boolean | null;
  tendered: string;
  onNeedsChange: (needs: boolean) => void;
  onTendered: (value: string) => void;
  error: string | null;
  /** O cliente ja tentou enviar: o erro aparece no campo mesmo vazio. */
  revealError?: boolean;
  disabled?: boolean;
}) {
  const parsed = parseMoney(tendered, { currency, locale }, {
    minCents: 0,
    maxCents: MAX_MONEY_INPUT_CENTS,
    allowNegative: false,
  });
  const cents = parsed.ok ? parsed.cents : null;
  const changeCents =
    cents !== null && cents >= totalCents ? cents - totalCents : null;

  /*
   * LOJA SEM TROCO NESTA MODALIDADE (09/11/2026): a linha diz o que fazer e
   * sobra UMA resposta, ativa ("Levo o valor certinho"), no lugar do "Vou
   * precisar de troco" apagado que o cliente nao entendia. Continua sendo uma
   * escolha do cliente, e nao um padrao silencioso: se a politica de troco
   * muda no meio do pedido, quem tinha pedido troco precisa confirmar de novo
   * (checkout-continuity.behavior.test.ts).
   */
  const noChange = maxChangeCents === 0;
  // Duas notas, como no prototipo v7: com "Nao preciso" e "Outro valor" sao quatro
  // respostas, numa grade 2 x 2 — nenhuma sobra sozinha numa linha.
  const quick = changeSuggestions(totalCents, maxChangeCents).slice(0, 2);
  // O erro so depois de o cliente digitar: logo apos "Sim, preciso" o campo
  // esta vazio de proposito, e pintar de vermelho ali era gritar por nada. O
  // envio continua barrado pela mesma regra (validateChange) ate ele responder.
  const shownError = tendered.trim() || revealError ? error : null;
  const asInput = (value: number) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value / 100);

  /*
   * O TROCO NUMA LINHA SO (prototipo v7, 19/11/2026): "Nao preciso", as notas que
   * COBREM o total (uma nota de R$ 50 num pedido de R$ 60,90 nem aparece) e
   * "Outro valor", que abre o campo. Um toque na nota ja diz o troco embaixo:
   * "Troco de R$ 39,10. A loja separa antes de sair." Antes eram dois passos
   * (sim/nao, depois o valor). As respostas continuam sendo radios nativos.
   */
  const onQuick = quick.find((value) => value === cents);
  const custom = needsChange === true && onQuick === undefined;
  const short = (value: number) => money(value, { currency, locale }).replace(/[.,]00$/, '');

  return (
    <fieldset className="shop-change" disabled={disabled}>
      <legend className="shop-field__label">{noChange ? t.payment.needsChange : t.payment.changeFor}</legend>
      {noChange ? (
        <p className="shop-field__hint shop-change__only">{t.payment.exactOnly}</p>
      ) : null}
      <div className="shop-change__choice shop-change__choice--notes" data-count={noChange ? 1 : quick.length + 2}>
        <label className={needsChange === false ? 'is-on' : ''}>
          <input
            type="radio"
            name="cash-change"
            checked={needsChange === false}
            onChange={() => onNeedsChange(false)}
          />
          <span>{noChange ? t.payment.exactConfirm : t.payment.exactAmount}</span>
        </label>
        {noChange ? null : quick.map((value) => (
          <label key={value} className={needsChange === true && onQuick === value ? 'is-on' : ''}>
            <input
              type="radio"
              name="cash-change"
              checked={needsChange === true && onQuick === value}
              onChange={() => { onNeedsChange(true); onTendered(asInput(value)); }}
            />
            <span>{short(value)}</span>
          </label>
        ))}
        {noChange ? null : <label className={custom ? 'is-on' : ''}>
          <input
            type="radio"
            name="cash-change"
            checked={custom}
            onChange={() => { onNeedsChange(true); onTendered(''); }}
          />
          <span>{t.payment.needChange}</span>
        </label>}
      </div>

      {custom && !noChange ? (
        <div className="shop-change__amount">
          <label className="shop-field">
            <span className="shop-field__label">{t.payment.changeOther}</span>
            <input
              inputMode="decimal"
              value={tendered}
              disabled={disabled}
              onChange={(event) => onTendered(event.target.value)}
              placeholder={t.payment.changePlaceholder}
              aria-invalid={shownError ? 'true' : undefined}
              aria-describedby={shownError ? 'change-error' : 'change-hint'}
            />
          </label>
        </div>
      ) : null}
      {needsChange && !noChange ? (
        shownError ? (
          <span className="shop-field__error" id="change-error" role="alert">
            {shownError}
          </span>
        ) : (
          <span className={changeCents !== null ? 'shop-field__hint shop-change__back' : 'shop-field__hint'} id="change-hint" role="status">
            {changeCents !== null
              ? <>{t.payment.changeBackLead} <strong>{money(changeCents, { currency, locale })}</strong>{t.payment.changeBackTail}</>
              : t.payment.changeCap(
                  money(maxChangeCents, { currency, locale }),
                )}
          </span>
        )
      ) : null}
    </fieldset>
  );
}

// `validateChange` (o troco com as MESMAS regras do servidor) mudou para
// `state/checkout-rules.ts`: os testes rodam por Node puro e nao conseguem
// importar um `.tsx`. A regra continua uma so; este componente recebe o erro
// pronto via prop.

function Glyph({
  kind,
}: {
  kind: 'cash' | 'card' | 'card-online' | 'pix' | 'voucher';
}) {
  if (kind === 'card-online') {
    /*
     * Cartão COM CADEADO, e não o mesmo retângulo do cartão na porta.
     *
     * A confusão que este desenho evita é a mais cara desta tela: dois cartões
     * idênticos empilhados fazem o olho pular a linha, e a linha pulada aqui é
     * a diferença entre já ter pago e ainda dever — que termina com o
     * entregador cobrando de novo um pedido pago. O cadeado também é a única
     * parte do card que diz, sem texto, que o número vai embaralhado.
     */
    return (
      <svg className="shop-pay__glyph" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
        <path d="M2.5 10h19" />
        <rect x="13.5" y="13" width="7" height="5" rx="1.2" />
        <path d="M15.5 13v-1.5a1.5 1.5 0 0 1 3 0V13" />
      </svg>
    );
  }
  if (kind === 'card') {
    return (
      <svg className="shop-pay__glyph" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
        <path d="M2.5 10h19" />
      </svg>
    );
  }
  if (kind === 'voucher') {
    /*
     * Cartão COM TALHER, e não o mesmo retângulo do crédito.
     *
     * O vale passa pela mesma maquininha, então o desenho fica na mesma
     * família — mas dois cartões idênticos empilhados fariam o olho pular a
     * linha inteira, que é justamente a linha que este cliente procura. O
     * talher é o que diz "refeição" sem depender de ler o rótulo.
     */
    return (
      <svg className="shop-pay__glyph" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
        <path d="M9 9v6" />
        <path d="M14.5 9v2.5a1.5 1.5 0 0 0 1.5 1.5v2" />
      </svg>
    );
  }
  if (kind === 'pix') {
    return (
      <svg className="shop-pay__glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3.5 20.5 12 12 20.5 3.5 12 12 3.5Z" />
      </svg>
    );
  }
  return (
    <svg className="shop-pay__glyph" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2.5" y="6.5" width="19" height="11" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}
