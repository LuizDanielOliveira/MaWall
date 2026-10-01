import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { SealedCard } from '../api';
import { tc } from '../card-strings';
import { money } from '../format';
import {
  coerceInstallments,
  EMPTY_CARD_HOLDER_FIELDS,
  holderFieldError,
  installmentPlan,
  maskTaxId,
  type CardHolderField,
  type CardHolderFields,
} from '../state/card-form';
import {
  createCardSdk,
  loadCardSdk,
  mountSecureFields,
  prepareCardPayment,
  resolvePaymentMethod,
  SECURE_FIELD_IDS,
  type CardSdk,
  type SealFailureReason,
  type SecureFieldsHandle,
  type SecureFieldKind,
} from '../state/card-tokenization';
import type { OnlineCardPolicy } from '../state/online-payment';
import { Card3D } from './Card3D';
import { useCardPreviewFocus, type CardPreviewField } from '../state/card-preview-focus';

/**
 * O FORMULÁRIO DE CARTÃO — e o que ele NÃO enxerga é a mudança desta versão.
 *
 * ANTES (PagBank): cinco `<input>` nossos, e o número, a validade e o CVV
 * viviam no `useState` deste componente. Isso mantinha o PAN fora do servidor,
 * mas não fora do nosso JavaScript — os dezesseis dígitos passavam por um
 * `onChange` a cada tecla, e a garantia de que ninguém os registrava era
 * disciplina, sustentada por um teste de contrato que proíbe `console` neste
 * arquivo.
 *
 * AGORA (Mercado Pago Secure Fields): número, validade e código de segurança
 * são IFRAMES do provedor, montados dentro de três `<div>` vazias deste
 * componente. Este arquivo não tem `value`, `ref` nem `onChange` para eles, e
 * não é por escolha de estilo: não existe API para ler o que está lá dentro. A
 * política de mesma-origem do navegador está entre este código e aquele texto.
 *
 * O QUE CONTINUA NOSSO: o nome impresso e o CPF do titular — dois campos de
 * texto comum que o SDK recebe como parâmetro — e o parcelamento, que é regra
 * da filial. Só isso mora no `useState` daqui.
 *
 * A INTERFACE CONTINUA SENDO UM `ref` COM UM VERBO SÓ. Um `onChange` que
 * entregasse os campos ao checkout colocaria dado de portador no estado de um
 * componente de mil linhas, a um registro de depuração de distância de virar
 * incidente. Aqui o checkout tem exatamente `seal()`, e recebe de volta só o
 * token.
 *
 * CARREGADO SOB DEMANDA. Este arquivo é um pedaço próprio: quem paga em
 * dinheiro, que é a maioria, não baixa uma linha dele. E a biblioteca do
 * provedor não está empacotada aqui — ela vem do CDN dele, porque hospedá-la
 * nos puxaria para dentro do escopo PCI (ver `card-tokenization`).
 */

export type CardFormHandle = {
  /** Checks holder fields and provider validity, without creating a token. */
  validateHolder(): boolean;
  /**
   * Resolve a bandeira, pede o token ao provedor e devolve o pacote.
   *
   * Devolve `null` quando não deu — e a razão já está pintada na tela. O
   * checkout não precisa saber por quê: ele só não envia.
   */
  seal(): Promise<SealedCard | null>;
};

type Phase = 'idle' | 'loading' | 'preparing' | 'approved';

export function CardPaymentForm({
  policy,
  totalCents,
  currency,
  locale,
  disabled = false,
  experience = false,
  cardPage = false,
  onCardPageChange,
  onPreparedChange,
  branchLabel,
  cardChoices,
  cardFooter,
  ref,
}: {
  policy: OnlineCardPolicy;
  totalCents: number;
  currency: string;
  locale: string;
  disabled?: boolean;
  experience?: boolean;
  cardPage?: boolean;
  onCardPageChange?: (open: boolean) => void;
  onPreparedChange?: (ready: boolean) => void;
  branchLabel?: string;
  cardChoices?: React.ReactNode;
  cardFooter?: React.ReactNode;
  ref?: React.Ref<CardFormHandle>;
}) {
  const [fields, setFields] = useState<CardHolderFields>(
    EMPTY_CARD_HOLDER_FIELDS,
  );
  const [installments, setInstallments] = useState(1);
  const [confirmed, setConfirmed] = useState(false);
  const [secureValid, setSecureValid] = useState<Partial<Record<SecureFieldKind, boolean>>>({});
  const [secureTouched, setSecureTouched] = useState(false);
  const [secureVisited, setSecureVisited] = useState<Partial<Record<SecureFieldKind, boolean>>>({});
  const [providerBack, setProviderBack] = useState<boolean | null>(null);
  const [providerFocus, setProviderFocus] = useState<CardPreviewField | null>(null);
  const secureValidity = useRef<Partial<Record<SecureFieldKind, boolean>>>({});
  const secureReady = () => ['cardNumber', 'expirationDate', 'securityCode'].every(kind => secureValidity.current[kind as SecureFieldKind] === true);
  function validateSecure() { const ready = secureReady(); setSecureTouched(!ready); if (!ready) onCardPageChange?.(true); return ready; }
  useEffect(() => { onPreparedChange?.(confirmed); }, [confirmed, onPreparedChange]);
  const [phase, setPhase] = useState<Phase>('loading');
  const [invalid, setInvalid] = useState<{
    field: CardHolderField;
    message: string;
  } | null>(null);
  const [failure, setFailure] = useState<SealFailureReason | null>(null);
  /**
   * A BANDEIRA detectada pelos primeiros digitos — perguntada ao PROVEDOR
   * (`resolvePaymentMethod`), nunca adivinhada por tabela nossa. `null` =
   * ainda sem BIN, ou bandeira que o provedor nao reconheceu.
   */
  const [brand, setBrand] = useState<string | null>(null);
  /** Descarta resposta atrasada de um BIN que ja mudou. */
  const brandSeq = useRef(0);

  const inputs = useRef<Partial<Record<CardHolderField, HTMLInputElement | null>>>(
    {},
  );
  const pageTitleRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { if (cardPage) pageTitleRef.current?.focus({ preventScroll: true }); }, [cardPage]);
  /*
   * O SDK E OS CAMPOS VIVEM EM `ref`, e não em `useState`, por uma razão que
   * não é performance: eles são objetos com IFRAMES pendurados. Guardá-los em
   * estado faria cada re-render (uma tecla no nome, uma troca de parcela)
   * competir com a identidade deles, e um `setState` inocente em outro lugar
   * remontaria os campos — apagando o que o cliente já digitou no meio do
   * cartão, sem nenhum erro no caminho.
   */
  const sdkRef = useRef<CardSdk | null>(null);
  const secureRef = useRef<SecureFieldsHandle | null>(null);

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
   * A BIBLIOTECA VEM E OS CAMPOS SOBEM AQUI, na montagem — não no toque em
   * "Pagar".
   *
   * Diferença dura em relação ao trilho anterior: lá o SDK só era NECESSÁRIO no
   * fim, e buscá-lo cedo era otimização. Aqui os campos de número, validade e
   * código de segurança SÃO o SDK — sem ele montado não há onde digitar, e a
   * tela seria três retângulos vazios. Por isso a fase inicial é `loading` e
   * não `idle`: prometer um formulário pronto antes de os iframes existirem é
   * como o cliente toca num campo que não responde e conclui que o site
   * quebrou.
   *
   * A chave pública entra no construtor e é a DA CONTA DA FILIAL que recebe;
   * por isso a dependência em `policy.publicKey` — uma loja que troque de conta
   * enquanto a aba está aberta precisa de campos novos, não dos antigos
   * apontando para a conta anterior.
   */
  useEffect(() => {
    let alive = true;
    setPhase('loading');
    secureValidity.current = {}; setSecureValid({}); setSecureTouched(false); setConfirmed(false); setProviderFocus(null); setProviderBack(null); setSecureVisited({});
    void loadCardSdk()
      .then((Sdk) => {
        if (!alive) return;
        const sdk = createCardSdk(Sdk, policy.publicKey, locale);
        const mounted = mountSecureFields(
          sdk,
          {
            cardNumber: '',
            expirationDate: 'MM/AA',
            securityCode: '',
          },
          // A bandeira acende junto do BIN: pergunta ao provedor e pinta a
          // faixa; resposta atrasada de um BIN antigo e descartada.
          (bin) => {
            const seq = ++brandSeq.current;
            if (!bin) {
              setBrand(null);
              return;
            }
            void resolvePaymentMethod(sdk, bin).then((pm) => {
              if (!alive || seq !== brandSeq.current) return;
              setBrand(pm?.paymentMethodId ?? null);
            });
          },
          (kind, state) => {
            if (!alive) return;
            if (state.valid !== undefined) {
              secureValidity.current = { ...secureValidity.current, [kind]: state.valid };
              setSecureValid(secureValidity.current);
              if (!state.valid) setConfirmed(false);
            }
            if (state.edited) setConfirmed(false);
            const projected: CardPreviewField = kind === 'cardNumber' ? 'number' : kind === 'expirationDate' ? 'expiry' : 'cvc';
            if (state.focused === true) { setProviderFocus(projected); setProviderBack(projected === 'cvc'); }
            if (state.focused === false) { setProviderFocus(current => current === projected ? null : current); setProviderBack(false); setSecureVisited(current => ({...current, [kind]: true})); }
          },
        );
        if (!alive) {
          mounted?.destroy();
          return;
        }
        if (!mounted) {
          setPhase('idle');
          setFailure('fields');
          return;
        }
        sdkRef.current = sdk;
        secureRef.current = mounted;
        setPhase('idle');
      })
      .catch(() => {
        if (!alive) return;
        setPhase('idle');
        setFailure('sdk');
      });
    return () => {
      alive = false;
      secureRef.current?.destroy();
      secureRef.current = null;
      sdkRef.current = null;
    };
  }, [policy.publicKey, locale]);

  function change(field: CardHolderField, raw: string) {
    /*
     * Cada campo tem o SEU corte, e o do e-mail não é cosmético: o servidor
     * valida com `@MaxLength(120)`, então um endereço colado com lixo no fim
     * derrubaria o pedido inteiro com 400 depois de o cartão já ter virado
     * token. `trimStart` porque colar de um aplicativo de mensagem traz espaço
     * na frente, e espaço na frente é um e-mail inválido que o cliente não
     * consegue enxergar.
     */
    const value =
      field === 'taxId'
        ? maskTaxId(raw)
        : field === 'email'
          ? raw.trimStart().slice(0, 120)
          : raw.slice(0, 60);
    setFields((current) => ({ ...current, [field]: value }));
    setConfirmed(false);
    // O erro some no primeiro toque no campo acusado: mantê-lo aceso enquanto
    // a pessoa corrige faz ela achar que a correção não pegou.
    if (invalid?.field === field) setInvalid(null);
    if (failure) setFailure(null);
  }

  useImperativeHandle(
    ref,
    (): CardFormHandle => ({
      validateHolder() {
        const problem = holderFieldError(fields, policy.publicKey);
        setInvalid(problem);
        if (problem) { onCardPageChange?.(true); requestAnimationFrame(() => inputs.current[problem.field]?.focus()); }
        return problem === null && validateSecure();
      },
      async seal() {
        const problem = holderFieldError(fields, policy.publicKey);
        if (problem) {
          setInvalid(problem);
          onCardPageChange?.(true);
          requestAnimationFrame(() => inputs.current[problem.field]?.focus());
          return null;
        }
        setInvalid(null);
        setFailure(null);
        const sdk = sdkRef.current;
        const secure = secureRef.current;
        /*
         * Falha fechada, e as duas metades têm motivos diferentes: sem `sdk` a
         * biblioteca não chegou; sem `secure` os campos não subiram. As frases
         * são distintas porque o conserto é distinto — uma é conexão, a outra é
         * recarregar a página.
         */
        if (!sdk) {
          setFailure('sdk');
          onCardPageChange?.(true);
          return null;
        }
        if (!secure) {
          setFailure('fields');
          onCardPageChange?.(true);
          return null;
        }
        setPhase('preparing');
        const prepared = await prepareCardPayment({
          sdk,
          fields,
          installments: chosen,
          bin: secure.bin(),
          /*
           * O QUE O CLIENTE DIGITOU, ou `null` — e nunca uma invenção nossa.
           *
           * Vazio vira `null` de propósito: string vazia passaria pelo
           * `@IsOptional()` do DTO e morreria no `@IsEmail()`, derrubando com
           * 400 um pedido cujo cartão já foi tokenizado.
           *
           * Quando é `null`, o servidor cai numa constante única do produto
           * (`PAGADOR_SEM_EMAIL`). Isso é o pior sinal que o antifraude pode
           * receber — o MESMO endereço para todo comprador de toda loja — e é
           * exatamente por isso que este campo passou a existir na tela: para
           * que o caminho da constante seja a exceção, e não a regra.
           */
          payerEmail: fields.email.trim() || null,
        });
        if (!prepared.ok) {
          setPhase('idle');
          setFailure(prepared.reason);
          onCardPageChange?.(true);
          return null;
        }
        setPhase('approved');
        return prepared.sealed;
      },
    }),
    [fields, chosen, onCardPageChange],
  );

  const busy = phase === 'loading' || phase === 'preparing';
  const locked = disabled || busy;
  const previewRoot = useRef<HTMLDivElement>(null);
  const [focusedField, setFocusedField] = useState<CardPreviewField | null>(null);
  const focusedBack = useCardPreviewFocus(previewRoot, SECURE_FIELD_IDS, experience && !locked, setFocusedField);
  const errorOf = (field: CardHolderField) =>
    invalid?.field === field ? invalid.message : null;

  return (
    <div ref={previewRoot} className={experience ? 'shop-cardpay shop-cardpay--v5' : 'shop-cardpay'} data-card-page={cardPage || undefined}>
      {experience ? <>
        {cardPage ? <header className="shop-cardpay__page-head">
          <button type="button" disabled={locked} aria-label={tc.preview.back}
            onClick={() => onCardPageChange?.(false)}>←</button>
          <div><h2 id="card-title" ref={pageTitleRef} tabIndex={-1} data-step-title="card">{tc.preview.title}</h2>
            <p>{tc.preview.terms(plan.length)}{branchLabel ? ` · ${branchLabel}` : ''}</p></div>
        </header> : null}
        {confirmed && !cardPage ? <div className="shop-cardpay__confirmed" role="status">
          <span className="shop-cardpay__mini" aria-hidden="true">{brand ? BRAND_LABEL[brand] ?? brand : 'Crédito'}</span>
          <div><strong>{tc.preview.ready}</strong><span>{fields.holder.trim()} · {chosen}x</span></div>
          <button type="button" disabled={locked} onClick={() => {
            setConfirmed(false); onCardPageChange?.(true);
            inputs.current.holder?.focus();
          }}>{tc.preview.change}</button>
        </div> : null}
        {!cardPage && onCardPageChange && !confirmed ? <button type="button" className="shop-cardpay__open" disabled={locked}
          onClick={() => onCardPageChange(true)}>Adicionar cartão</button> : null}
      </> : null}
      {cardPage ? cardChoices : null}
      {/* Keep the same provider-owned iframes mounted when returning to review. */}
      <div className="shop-cardpay__editor" hidden={experience && Boolean(onCardPageChange) && !cardPage}>
      {experience ? <Card3D holder={fields.holder} brand={brand} installments={chosen} disabled={locked} focusedBack={providerFocus ? providerBack : focusedField === "holder" ? false : providerBack ?? focusedBack} focusedField={providerFocus ?? focusedField} completed={{ number: secureValid.cardNumber === true, expiry: secureValid.expirationDate === true, cvc: secureValid.securityCode === true }} /> : null}


      {/*
        OS TRÊS RETÂNGULOS EMPRESTADOS.

        São `<div>` vazias, e o `id` de cada uma viaja para o SDK por NOME (ver
        `SECURE_FIELD_IDS`). O iframe do provedor nasce dentro delas.

        O `<label>` é um `<span>` com `id` e não um `<label htmlFor>`: `htmlFor`
        aponta para um controle de formulário, e aqui não há nenhum deste lado
        da fronteira — o controle está dentro do iframe, fora do alcance do
        documento. Um `htmlFor` apontando para uma `<div>` é um rótulo que
        leitor de tela anuncia e clique nenhum ativa.
      */}
      <div className="shop-field">
        <span className="shop-cardpay__numrow">
          <span className="shop-field__label" id="card-number-label">
            {tc.numberLabel}
          </span>
          {/* AS BANDEIRAS, acesas pelo provedor a partir dos primeiros
              digitos (binChange -> getPaymentMethods): a fileira fica
              apagada ate o BIN existir; a reconhecida acende. Grafismo puro
              — o leitor de tela ouve a linha de status logo abaixo. */}
          <BrandStrip active={brand} />
        </span>
        <div
          className="shop-cardpay__secure-field"
          id={SECURE_FIELD_IDS.cardNumber}
          data-valid={secureValid.cardNumber === true || undefined}
          aria-invalid={(secureTouched || secureVisited.cardNumber) && secureValid.cardNumber !== true || undefined}
          aria-labelledby="card-number-label"
        />
        {brand ? (
          <span className="shop-cardpay__sr" role="status">
            {tc.brandDetected(BRAND_LABEL[brand] ?? brand)}
          </span>
        ) : null}
      </div>

      <label className="shop-field">
        <span className="shop-field__label">{tc.holderLabel}</span>
        <input
          ref={(node) => {
            inputs.current.holder = node;
          }}
          value={fields.holder}
          onChange={(event) => change('holder', event.target.value)}
          onBlur={() => { const problem = holderFieldError(fields, policy.publicKey); if (problem?.field === 'holder') setInvalid(problem); }}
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

      <div className="shop-cardpay__row">
        <div className="shop-field">
          <span className="shop-field__label" id="card-expiry-label">
            {tc.expiryLabel}
          </span>
          <div
            className="shop-cardpay__secure-field"
            id={SECURE_FIELD_IDS.expirationDate}
          data-valid={secureValid.expirationDate === true || undefined}
          aria-invalid={(secureTouched || secureVisited.expirationDate) && secureValid.expirationDate !== true || undefined}
            aria-labelledby="card-expiry-label"
          />
        </div>

        <div className="shop-field">
          <span className="shop-field__label" id="card-cvc-label">
            {tc.cvcLabel}
          </span>
          <div
            className="shop-cardpay__secure-field"
            id={SECURE_FIELD_IDS.securityCode}
          data-valid={secureValid.securityCode === true || undefined}
          aria-invalid={(secureTouched || secureVisited.securityCode) && secureValid.securityCode !== true || undefined}
            aria-labelledby="card-cvc-label"
            aria-describedby="card-cvc-hint"
          />
        </div>
      </div>
      {/* A ajuda do CVV em LARGURA CHEIA, abaixo da fileira: dentro da coluna
          do campo ela quebrava numa tira estreita ao lado do proprio campo
          (veredito 28/08). Nao ha controle proprio para ancorar — o campo e
          um iframe do provedor — entao o vinculo e por aria-describedby. */}
      <span className="shop-field__hint" id="card-cvc-hint">
        {tc.cvcHint}
      </span>

      <label className="shop-field">
        <span className="shop-field__label">{tc.taxIdLabel}</span>
        <input
          ref={(node) => {
            inputs.current.taxId = node;
          }}
          value={fields.taxId}
          onChange={(event) => change('taxId', event.target.value)}
          onBlur={() => { const problem = holderFieldError(fields, policy.publicKey); if (problem?.field === 'taxId') setInvalid(problem); }}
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
          <span className={experience ? "shop-cardpay__sr" : "shop-field__hint"} id="card-taxid-hint">
            {tc.taxIdHint}
          </span>
        )}
      </label>

      {/* O E-MAIL, e ele fica DEPOIS do CPF por ser o único campo que a pessoa
          pode pular. Um campo opcional no meio de obrigatórios faz quem está
          com pressa parar para decidir; no fim, ele é passável de vista.

          `type="email"` e `autoComplete="email"` juntos são o que faz o
          celular abrir o teclado com o `@` e o navegador oferecer o endereço
          que a pessoa já usa — sem isso o campo opcional simplesmente não é
          preenchido, e um campo que ninguém preenche não conserta sinal
          nenhum. `inputMode="email"` cobre o teclado onde o `type` não basta. */}
      <label className="shop-field">
        <span className="shop-field__label">{tc.emailLabel}</span>
        <input
          ref={(node) => {
            inputs.current.email = node;
          }}
          value={fields.email}
          onChange={(event) => change('email', event.target.value)}
          onBlur={() => { const problem = holderFieldError(fields, policy.publicKey); if (problem?.field === 'email') setInvalid(problem); }}
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={locked}
          aria-invalid={errorOf('email') ? 'true' : undefined}
          aria-describedby={
            errorOf('email') ? 'card-email-error' : 'card-email-hint'
          }
        />
        {errorOf('email') ? (
          <span className="shop-field__error" id="card-email-error" role="alert">
            {errorOf('email')}
          </span>
        ) : (
          <span className={experience ? "shop-cardpay__sr" : "shop-field__hint"} id="card-email-hint">
            {tc.emailHint}
          </span>
        )}
      </label>

      {experience ? <details className="shop-cardpay__holder-help">
        <summary>{tc.holderHelp}</summary>
        <p>{tc.taxIdHint}</p><p>{tc.emailHint}</p>
      </details> : null}

      {/* O parcelamento só existe onde a filial permitiu mais de uma parcela —
          um seletor com uma opção só é um campo que pede decisão sem oferecer
          escolha. */}
      {plan.length > 1 ? (
        experience ? <fieldset className="shop-cardpay__installments" disabled={locked}>
          <legend className="shop-field__label">{tc.installmentsLabel}</legend>
          <div className="shop-cardpay__installment-options">
            {plan.map(option => <label key={option.count} className={chosen === option.count ? 'is-on' : undefined}>
              <input type="radio" name="card-installments" value={option.count} checked={chosen === option.count}
                onChange={() => { setInstallments(option.count); setConfirmed(false); }} />
              <strong>{option.count}x</strong><span>{money(option.amountCents, { currency, locale })}</span>
              <span className="shop-cardpay__sr">{option.count === 1
                ? tc.installmentsSingle(money(option.amountCents, { currency, locale }))
                : tc.installmentsOption(option.count, money(option.amountCents, { currency, locale }), money(option.totalCents, { currency, locale }))}</span>
            </label>)}
          </div>
          {policy.minInstallmentCents > 0 ? <p className="shop-field__hint">{tc.installmentsFloor(money(policy.minInstallmentCents, { currency, locale }))}</p> : null}
        </fieldset> : <label className="shop-field">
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

      {/* UMA linha de estado, e ela diz o que está acontecendo AGORA. Um
          spinner mudo durante uma tokenização de três segundos é o que faz o
          cliente apertar "Pagar" outra vez. */}
      {busy ? (
        <p className="shop-cardpay__status" role="status">
          <strong>
            {phase === 'loading' ? tc.statusLoading : tc.statusPreparing}
          </strong>
          {phase === 'preparing' ? <span>{tc.statusTokenizing}</span> : null}
        </p>
      ) : null}

      {phase === 'approved' && disabled ? (
        /*
         * O token só prepara os dados; a confirmação financeira vem do
         * servidor e ainda pode resultar em recusa ou desafio do emissor.
         * Este aviso neutro acompanha apenas o envio ativo do checkout.
         * Ao liberar o formulário após uma recusa, o pai retira disabled:
         * não podemos manter um aviso de envio ao lado do erro do pedido.
         */
        <p className="shop-cardpay__status" role="status">
          <strong>{tc.statusApproved}</strong>
        </p>
      ) : null}

      {failure ? (
        <p className="shop-cardpay__failure" role="alert">
          <strong>
            {failure === 'sdk'
              ? tc.errorSdk
              : failure === 'fields'
                ? tc.errorFields
                : failure === 'brand'
                  ? tc.errorBrand
                  : failure === 'timeout'
                    ? tc.errorTimeout
                    : tc.errorTokenize}
          </strong>
          <span>
            {failure === 'sdk'
              ? tc.errorSdkHint
              : failure === 'fields'
                ? tc.errorFieldsHint
                : failure === 'brand'
                  ? tc.errorBrandHint
                  : failure === 'timeout'
                    ? tc.errorTimeoutHint
                    : tc.errorTokenizeHint}
          </span>
        </p>
      ) : null}
      {(secureTouched && !secureReady() || Object.keys(secureVisited).some(kind => secureVisited[kind as SecureFieldKind] && secureValid[kind as SecureFieldKind] !== true)) ? <p className="shop-field__error" role="alert">{tc.errorSecureIncomplete}</p> : null}
      {cardFooter}
      <p className="shop-cardpay__secure">
        <LockGlyph />
        {tc.secure}
      </p>
      {experience ? <div className="shop-cardpay__confirmation">
        <button type="button" className="shop-cardpay__confirm" disabled={locked || !secureReady() || holderFieldError(fields, policy.publicKey) !== null} onClick={() => {
          const problem = holderFieldError(fields, policy.publicKey);
          setInvalid(problem);
          if (problem) { inputs.current[problem.field]?.focus(); return; }
          if (!validateSecure()) return;
          setConfirmed(true); onCardPageChange?.(false);
        }}>{tc.preview.confirm}<span>{tc.preview.confirmInstallment(chosen, money(plan.find(option => option.count === chosen)?.amountCents ?? totalCents, { currency, locale }))}</span></button>
        <p>{tc.preview.confirmHint}</p>
      </div> : null}
      </div>
    </div>
  );
}

/** Os nomes que o leitor de tela (e o chip generico) falam por bandeira. */
const BRAND_LABEL: Record<string, string> = {
  visa: 'Visa',
  master: 'Mastercard',
  amex: 'American Express',
  elo: 'Elo',
  hipercard: 'Hipercard',
};

/**
 * A FILEIRA DE BANDEIRAS — marcas desenhadas aqui dentro (CSP nao deixa
 * imagem de fora sem custo, e nao precisa: sao formas simples). Todas
 * apagadas ate o provedor reconhecer o BIN; a reconhecida acende. Uma
 * bandeira fora das cinco vira um chip com o proprio nome.
 */
function BrandStrip({ active }: { active: string | null }) {
  const known = ['visa', 'master', 'amex', 'elo', 'hipercard'];
  const cls = (id: string) =>
    active === id ? 'shop-cardpay__brand is-on' : active ? 'shop-cardpay__brand is-dim' : 'shop-cardpay__brand';
  return (
    <span className="shop-cardpay__brands" aria-hidden="true">
      {/* VISA: o azul da marca (#1434CB) sobre branco, na inclinação que
          torna a palavra reconhecível de relance. */}
      <span className={cls('visa')}>
        <svg viewBox="0 0 40 26">
          <rect width="40" height="26" rx="4" fill="#ffffff" />
          <rect x="0.5" y="0.5" width="39" height="25" rx="3.5" fill="none" stroke="#e6e0d6" />
          <text x="20" y="17.6" textAnchor="middle" fontFamily="'Helvetica Neue', Arial, sans-serif" fontSize="11" fontStyle="italic" fontWeight="700" letterSpacing="-0.6" fill="#1434cb">VISA</text>
        </svg>
      </span>
      {/* MASTERCARD: os dois círculos que se cruzam — vermelho, âmbar e a
          faixa laranja da interseção. É literalmente a marca. */}
      <span className={cls('master')}>
        <svg viewBox="0 0 40 26">
          <rect width="40" height="26" rx="4" fill="#ffffff" />
          <rect x="0.5" y="0.5" width="39" height="25" rx="3.5" fill="none" stroke="#e6e0d6" />
          <circle cx="16.2" cy="13" r="7.4" fill="#eb001b" />
          <circle cx="23.8" cy="13" r="7.4" fill="#f79e1b" />
          <path d="M20 7.3a7.4 7.4 0 0 0 0 11.4 7.4 7.4 0 0 0 0-11.4z" fill="#ff5f00" />
        </svg>
      </span>
      {/* AMERICAN EXPRESS: o azul da marca (#006FCF) preenchendo o cartão, com
          a moldura branca fina que ela usa no selo pequeno. */}
      <span className={cls('amex')}>
        <svg viewBox="0 0 40 26">
          <rect width="40" height="26" rx="4" fill="#006fcf" />
          <rect x="2.5" y="2.5" width="35" height="21" rx="2" fill="none" stroke="#ffffff" strokeOpacity="0.5" />
          <text x="20" y="16.4" textAnchor="middle" fontFamily="'Helvetica Neue', Arial, sans-serif" fontSize="7.2" fontWeight="700" letterSpacing="0.4" fill="#ffffff">AMEX</text>
        </svg>
      </span>
      {/* ELO: fundo preto, os três pontos coloridos da assinatura (amarelo,
          azul, vermelho) e o nome em minúsculas. */}
      <span className={cls('elo')}>
        <svg viewBox="0 0 40 26">
          <rect width="40" height="26" rx="4" fill="#000000" />
          <circle cx="10.6" cy="9.4" r="2.1" fill="#ffcb05" />
          <circle cx="10.6" cy="16.6" r="2.1" fill="#00a4e0" />
          <circle cx="16.4" cy="13" r="2.1" fill="#ef4123" />
          <text x="27.5" y="17.2" textAnchor="middle" fontFamily="'Helvetica Neue', Arial, sans-serif" fontSize="10.5" fontWeight="700" fill="#ffffff">elo</text>
        </svg>
      </span>
      {/* HIPERCARD: o vermelho da marca com o nome abreviado — o selo é
          estreito demais para "Hipercard" inteiro sem virar borrão. */}
      <span className={cls('hipercard')}>
        <svg viewBox="0 0 40 26">
          <rect width="40" height="26" rx="4" fill="#b3131b" />
          <text x="20" y="17.2" textAnchor="middle" fontFamily="'Helvetica Neue', Arial, sans-serif" fontSize="9.2" fontStyle="italic" fontWeight="700" letterSpacing="-0.3" fill="#ffffff">Hiper</text>
        </svg>
      </span>
      {active && !known.includes(active) ? (
        <span className="shop-cardpay__brand is-on shop-cardpay__brand--chip">
          {BRAND_LABEL[active] ?? active.toUpperCase()}
        </span>
      ) : null}
    </span>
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
