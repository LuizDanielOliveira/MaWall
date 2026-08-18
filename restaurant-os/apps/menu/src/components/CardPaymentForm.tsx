import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { SealedCard } from '../api';
import { tc } from '../card-strings';
import { money } from '../format';
import {
  brandShape,
  cardFieldError,
  coerceInstallments,
  EMPTY_CARD_FIELDS,
  installmentPlan,
  maskCardNumber,
  maskExpiry,
  maskTaxId,
  type CardField,
  type CardFields,
} from '../state/card-form';
import {
  loadCardSdk,
  prepareCardPayment,
  type SealFailureReason,
} from '../state/card-tokenization';
import type { OnlineCardPolicy } from '../state/online-payment';

/**
 * OS DADOS DO CARTÃO — e o único componente desta loja que os enxerga.
 *
 * Os cinco campos vivem no `useState` DESTE componente e não sobem para o
 * checkout, para o `App` nem para o `localStorage`. O que sobe, quando o
 * cliente aperta "Pagar", é o `SealedCard`: um blob cifrado no navegador com a
 * chave pública do provedor. Nosso servidor nunca vê o número.
 *
 * POR ISSO A INTERFACE É UM `ref` E NÃO UM `onChange`. Um `onChange` que
 * entregasse os campos ao checkout colocaria o PAN no estado de um componente
 * de 970 linhas, a um registro de depuração de distância de virar incidente —
 * e um teste de contrato proíbe literalmente esse registro neste arquivo. Aqui o
 * checkout tem exatamente um verbo — `seal()` — e recebe de volta só o blob.
 *
 * CARREGADO SOB DEMANDA. Este arquivo é um pedaço próprio: quem paga em
 * dinheiro, que é a maioria, não baixa uma linha dele. E a biblioteca de
 * criptografia não está empacotada aqui — ela vem do CDN do provedor, porque
 * hospedá-la nos puxaria para dentro do escopo PCI (ver `card-tokenization`).
 */

export type CardFormHandle = {
  /**
   * Autentica (quando a filial exige 3-D Secure), cifra e devolve o blob.
   *
   * Devolve `null` quando não deu — e a razão já está pintada na tela, com o
   * foco no campo certo. O checkout não precisa saber por quê: ele só não
   * envia.
   */
  seal(): Promise<SealedCard | null>;
};

type Phase =
  | 'idle'
  | 'preparing'
  | 'three_ds'
  | 'three_ds_challenge'
  | 'encrypting'
  | 'approved';

/**
 * O id do retângulo onde o desafio do banco aparece.
 *
 * Constante porque ele viaja para o SDK do provedor por NOME, e não por
 * referência: um id digitado duas vezes é um desafio que abre por cima da
 * página inteira porque o SDK não achou o elemento.
 */
const CHALLENGE_CONTAINER_ID = 'card-3ds-challenge';

export function CardPaymentForm({
  policy,
  totalCents,
  currency,
  locale,
  customer,
  disabled = false,
  ref,
}: {
  policy: OnlineCardPolicy;
  totalCents: number;
  currency: string;
  locale: string;
  customer: { name: string; phone: string };
  disabled?: boolean;
  ref?: React.Ref<CardFormHandle>;
}) {
  const [fields, setFields] = useState<CardFields>(EMPTY_CARD_FIELDS);
  const [installments, setInstallments] = useState(1);
  const [phase, setPhase] = useState<Phase>('idle');
  const [invalid, setInvalid] = useState<{
    field: CardField;
    message: string;
  } | null>(null);
  const [failure, setFailure] = useState<SealFailureReason | null>(null);

  const inputs = useRef<Partial<Record<CardField, HTMLInputElement | null>>>({});

  const shape = brandShape(fields.number);
  const plan = installmentPlan(totalCents, policy);
  const chosen = coerceInstallments(installments, plan);

  /*
   * A SACOLA MUDA ENQUANTO O CARTÃO ESTÁ PREENCHIDO — e a parcela escolhida
   * pode deixar de existir. Sem esta correção o cliente enviaria "6x" de um
   * total que agora só parcela em 3, e a recusa viria do provedor.
   */
  useEffect(() => {
    if (chosen !== installments) setInstallments(chosen);
  }, [chosen, installments]);

  /*
   * A BIBLIOTECA COMEÇA A VIR AGORA, na montagem — não no toque em "Pagar".
   *
   * Entre escolher cartão e terminar de digitar cinco campos há, no mínimo,
   * dezenas de segundos; num 3G ruim isso é a diferença entre o script já
   * estar lá e o cliente olhar para um botão parado no momento mais caro do
   * fluxo. Falha em silêncio de propósito: o erro pertence ao `seal()`, que é
   * quando ele passa a impedir alguma coisa.
   */
  useEffect(() => {
    void loadCardSdk().catch(() => undefined);
  }, []);

  function change(field: CardField, raw: string) {
    const value =
      field === 'number'
        ? maskCardNumber(raw)
        : field === 'expiry'
          ? maskExpiry(raw)
          : field === 'taxId'
            ? maskTaxId(raw)
            : field === 'cvc'
              ? raw.replace(/\D+/g, '').slice(0, shape.cvcLength)
              : raw.slice(0, 60);
    setFields((current) => ({ ...current, [field]: value }));
    // O erro some no primeiro toque no campo acusado: mantê-lo aceso enquanto
    // a pessoa corrige faz ela achar que a correção não pegou.
    if (invalid?.field === field) setInvalid(null);
    if (failure) setFailure(null);
  }

  useImperativeHandle(
    ref,
    (): CardFormHandle => ({
      async seal() {
        const problem = cardFieldError(fields, new Date());
        if (problem) {
          setInvalid(problem);
          inputs.current[problem.field]?.focus();
          return null;
        }
        setInvalid(null);
        setFailure(null);
        setPhase('preparing');
        let sdk;
        try {
          sdk = await loadCardSdk();
        } catch {
          setPhase('idle');
          setFailure('sdk');
          return null;
        }
        setPhase(
          policy.threeDSecure === 'required' ? 'three_ds' : 'encrypting',
        );
        const prepared = await prepareCardPayment({
          sdk,
          fields,
          policy,
          installments: chosen,
          amountCents: totalCents,
          currency,
          environment: policy.environment,
          customer,
          challengeContainerId: CHALLENGE_CONTAINER_ID,
          onChallenge: () => setPhase('three_ds_challenge'),
        });
        if (!prepared.ok) {
          setPhase('idle');
          setFailure(prepared.reason);
          return null;
        }
        setPhase('approved');
        return prepared.sealed;
      },
    }),
    [fields, chosen, policy, totalCents, currency, customer],
  );

  const busy = phase !== 'idle' && phase !== 'approved';
  const locked = disabled || busy;
  const errorOf = (field: CardField) =>
    invalid?.field === field ? invalid.message : null;

  return (
    <div className="shop-cardpay">
      <p className="shop-cardpay__secure">
        <LockGlyph />
        {tc.secure}
      </p>

      <label className="shop-field">
        <span className="shop-field__label">{tc.numberLabel}</span>
        <input
          ref={(node) => {
            inputs.current.number = node;
          }}
          value={fields.number}
          onChange={(event) => change('number', event.target.value)}
          // `inputMode="numeric"` abre o teclado de números no celular: sem
          // ele são dezesseis dígitos caçados num teclado de letras.
          inputMode="numeric"
          autoComplete="cc-number"
          placeholder={tc.numberPlaceholder}
          disabled={locked}
          aria-invalid={errorOf('number') ? 'true' : undefined}
          aria-describedby={errorOf('number') ? 'card-number-error' : undefined}
        />
        {errorOf('number') ? (
          <span className="shop-field__error" id="card-number-error" role="alert">
            {errorOf('number')}
          </span>
        ) : null}
      </label>

      <div className="shop-cardpay__row">
        <label className="shop-field">
          <span className="shop-field__label">{tc.expiryLabel}</span>
          <input
            ref={(node) => {
              inputs.current.expiry = node;
            }}
            value={fields.expiry}
            onChange={(event) => change('expiry', event.target.value)}
            inputMode="numeric"
            autoComplete="cc-exp"
            placeholder={tc.expiryPlaceholder}
            disabled={locked}
            aria-invalid={errorOf('expiry') ? 'true' : undefined}
            aria-describedby={
              errorOf('expiry') ? 'card-expiry-error' : undefined
            }
          />
          {errorOf('expiry') ? (
            <span
              className="shop-field__error"
              id="card-expiry-error"
              role="alert"
            >
              {errorOf('expiry')}
            </span>
          ) : null}
        </label>

        <label className="shop-field">
          <span className="shop-field__label">{tc.cvcLabel}</span>
          <input
            ref={(node) => {
              inputs.current.cvc = node;
            }}
            value={fields.cvc}
            onChange={(event) => change('cvc', event.target.value)}
            inputMode="numeric"
            autoComplete="cc-csc"
            disabled={locked}
            aria-invalid={errorOf('cvc') ? 'true' : undefined}
            aria-describedby={errorOf('cvc') ? 'card-cvc-error' : 'card-cvc-hint'}
          />
          {errorOf('cvc') ? (
            <span className="shop-field__error" id="card-cvc-error" role="alert">
              {errorOf('cvc')}
            </span>
          ) : (
            <span className="shop-field__hint" id="card-cvc-hint">
              {shape.cvcLength === 4 ? tc.cvcHintAmex : tc.cvcHint}
            </span>
          )}
        </label>
      </div>

      <label className="shop-field">
        <span className="shop-field__label">{tc.holderLabel}</span>
        <input
          ref={(node) => {
            inputs.current.holder = node;
          }}
          value={fields.holder}
          onChange={(event) => change('holder', event.target.value)}
          autoComplete="cc-name"
          autoCapitalize="characters"
          placeholder={tc.holderPlaceholder}
          disabled={locked}
          aria-invalid={errorOf('holder') ? 'true' : undefined}
          aria-describedby={errorOf('holder') ? 'card-holder-error' : undefined}
        />
        {errorOf('holder') ? (
          <span className="shop-field__error" id="card-holder-error" role="alert">
            {errorOf('holder')}
          </span>
        ) : null}
      </label>

      <label className="shop-field">
        <span className="shop-field__label">{tc.taxIdLabel}</span>
        <input
          ref={(node) => {
            inputs.current.taxId = node;
          }}
          value={fields.taxId}
          onChange={(event) => change('taxId', event.target.value)}
          inputMode="numeric"
          // Sem `autoComplete` de documento: não existe token padrão para CPF,
          // e reaproveitar um genérico faz o navegador oferecer o campo errado.
          autoComplete="off"
          disabled={locked}
          aria-invalid={errorOf('taxId') ? 'true' : undefined}
          aria-describedby={
            errorOf('taxId') ? 'card-taxid-error' : 'card-taxid-hint'
          }
        />
        {errorOf('taxId') ? (
          <span className="shop-field__error" id="card-taxid-error" role="alert">
            {errorOf('taxId')}
          </span>
        ) : (
          <span className="shop-field__hint" id="card-taxid-hint">
            {tc.taxIdHint}
          </span>
        )}
      </label>

      {/* O parcelamento só existe onde a filial permitiu mais de uma parcela —
          um seletor com uma opção só é um campo que pede decisão sem oferecer
          escolha. */}
      {plan.length > 1 ? (
        <label className="shop-field">
          <span className="shop-field__label">{tc.installmentsLabel}</span>
          <select
            value={chosen}
            disabled={locked}
            onChange={(event) => setInstallments(Number(event.target.value))}
          >
            {plan.map((option) => (
              <option key={option.count} value={option.count}>
                {option.count === 1
                  ? tc.installmentsSingle(
                      money(option.amountCents, { currency, locale }),
                    )
                  : tc.installmentsOption(
                      option.count,
                      money(option.amountCents, { currency, locale }),
                      money(option.totalCents, { currency, locale }),
                    )}
              </option>
            ))}
          </select>
          {policy.minInstallmentCents > 0 ? (
            <span className="shop-field__hint">
              {tc.installmentsFloor(
                money(policy.minInstallmentCents, { currency, locale }),
              )}
            </span>
          ) : null}
        </label>
      ) : null}

      {/*
        O DESAFIO DO BANCO EMISSOR mora aqui dentro.

        O SDK do provedor desenha o iframe do emissor neste contêiner — a senha
        do cliente aparece numa página do banco, dentro de um quadro do
        provedor, e nunca nesta página nem no nosso servidor. Alguns emissores
        respondem sem desafio nenhum e o contêiner nem chega a ser usado; por
        isso ele só ocupa espaço quando há desafio de verdade.
      */}
      <div
        id={CHALLENGE_CONTAINER_ID}
        className={
          phase === 'three_ds_challenge'
            ? 'shop-cardpay__challenge is-on'
            : 'shop-cardpay__challenge'
        }
        aria-live="polite"
      />

      {/* UMA linha de estado, e ela diz o que está acontecendo AGORA. Um
          spinner mudo durante um 3-D Secure de oito segundos é o que faz o
          cliente apertar "Pagar" outra vez. */}
      {busy ? (
        <p className="shop-cardpay__status" role="status">
          <strong>
            {phase === 'preparing'
              ? tc.statusPreparing
              : phase === 'encrypting'
                ? tc.statusEncrypting
                : phase === 'three_ds_challenge'
                  ? tc.status3ds
                  : tc.statusCharging}
          </strong>
          {phase === 'three_ds' || phase === 'three_ds_challenge' ? (
            <span>{tc.status3dsHint}</span>
          ) : null}
        </p>
      ) : null}

      {phase === 'approved' ? (
        <p className="shop-cardpay__status is-ok" role="status">
          <strong>{tc.statusApproved}</strong>
        </p>
      ) : null}

      {failure ? (
        <p className="shop-cardpay__failure" role="alert">
          <strong>
            {failure === 'sdk'
              ? tc.errorSdk
              : failure === 'encrypt'
                ? tc.errorEncrypt
                : failure === 'three_ds_rejected'
                  ? tc.error3dsRejected
                  : tc.error3ds}
          </strong>
          <span>
            {failure === 'sdk'
              ? tc.errorSdkHint
              : failure === 'encrypt'
                ? tc.errorEncryptHint
                : failure === 'three_ds_rejected'
                  ? tc.error3dsRejectedHint
                  : tc.error3dsHint}
          </span>
        </p>
      ) : null}
    </div>
  );
}

function LockGlyph() {
  return (
    <svg className="shop-cardpay__lock" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4.5" y="10.5" width="15" height="9" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}
