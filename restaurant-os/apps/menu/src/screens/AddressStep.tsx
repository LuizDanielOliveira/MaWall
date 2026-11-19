import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ShopError, type Coordinate, type Quote } from "../api";
import { EMPTY_ADDRESS_FORM, type AddressForm } from "../state/address-form";
import { describeWait } from "../format";
import {
  isStaleCartSession,
  type QuoteAsk,
  type QuoteMemory,
} from "../state/quote-session";
import { money } from "../format";
import { prefersReducedMotion } from "../state/motion";
import { Icon } from "../components/Icon";
import { PriceTicker } from "../components/PriceTicker";
import { t } from "../strings";
import { BlockedArrow } from "./CheckoutScreen";
import "../shop-address.css";
import { SavedAddressChoices } from '../components/SavedAddressChoices';
import type { SavedAddress } from '../state/customer';
import { ADDRESS_COPY, CORREIOS_CEP_URL, MapCard } from '../components/AddressSheet';

// O rascunho do endereco mora em `state/address-form.ts`. Ele e um VALOR que o
// `App` usa no estado inicial, e enquanto vivia aqui o import estatico dele
// impedia que esta tela fosse carregada sob demanda.
export {
  EMPTY_ADDRESS_FORM,
  type AddressForm,
} from '../state/address-form';

/** Mascara so de exibicao; o servidor recebe os 8 digitos limpos. */
function maskPostalCode(raw: string) {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  return digits.length > 5
    ? `${digits.slice(0, 5)}-${digits.slice(5)}`
    : digits;
}

/**
 * `cart` viaja junto do endereco porque a cotacao e a UNICA porta onde o
 * desconto pode ser calculado (D1): o cupom nao ganha rota propria, ele entra
 * aqui e sai dentro do token assinado.
 *
 * Nao muda `quoteKeyOf`, e essa omissao e deliberada — ver o comentario de la.
 */
function payloadOf(
  form: AddressForm,
  cart?: { subtotalCents: number; couponCode: string | null; items?: Array<{ productId: string; quantity: number }> },
  allowMap = true,
): QuoteAsk {
  return {
    postalCode: form.postalCode,
    number: form.withoutNumber ? "S/N" : form.number.trim(),
    fulfillment: "DELIVERY",
    complement: form.complement.trim() || undefined,
    reference: form.reference.trim() || undefined,
    pin: allowMap ? (form.pin ?? undefined) : undefined,
    gps: allowMap ? (form.gps ?? undefined) : undefined,
    subtotalCents: cart?.subtotalCents,
    items: cart?.items,
    couponCode: cart?.couponCode || undefined,
  };
}

/** Identidade do que foi cotado: se muda, o token na mao nao vale mais. */
function keyOf(form: AddressForm, allowMap = true) {
  return JSON.stringify(payloadOf(form, undefined, allowMap));
}

/**
 * O que MUDA a taxa: CEP, numero, pino e GPS.
 *
 * Complemento e referencia entram no ticket e nao no calculo — cotar por causa
 * deles gastaria o orcamento pago da loja para receber a mesma taxa de volta.
 *
 * SACOLA E CUPOM TAMBEM NAO ENTRAM AQUI, e pelo mesmo motivo, que agora vale
 * dinheiro de duas formas: cotar a cada toque no "+" da sacola gastaria uma
 * consulta paga por item acrescentado, e a loja tem teto por hora. O desconto
 * mostrado acompanha a sacola por CONTA LOCAL (`state/coupon.ts`), a partir da
 * regra que a cotacao devolveu — e o valor que vale continua sendo o que o
 * servidor recalcula no envio.
 */
function quoteKeyOf(form: AddressForm, allowMap = true) {
  return JSON.stringify([
    form.postalCode,
    form.withoutNumber ? "S/N" : form.number.trim(),
    allowMap ? form.pin : null,
    allowMap ? form.gps : null,
  ]);
}

function addressComplete(form: AddressForm) {
  return form.postalCode.length === 8 &&
    (form.withoutNumber || form.number.trim().length > 0);
}

export function AddressStep({
  account = null,
  slug,
  currency,
  locale,
  initial,
  memory,
  cart,
  allowMap,
  allowPickup = true,
  confirmLabel,
  etaFallback,
  savedAddresses = [],
  onSelectAddress,
  onNewAddress,
  onConfirm,
  onPickup,
}: {
  account?: import('../api-customer').CustomerSession | null;
  slug: string;
  currency: string;
  locale: string;
  initial: AddressForm | null;
  /**
   * A memoria de cotacao da SESSAO — vem de fora porque esta tela e montada e
   * desmontada varias vezes no mesmo pedido (ir ao checkout, voltar em "Editar
   * endereco"). Se ela nascesse aqui, o token da cotacao ja paga morreria em
   * cada ida ao checkout, e a volta ao MESMO endereco viraria uma consulta nova
   * — ou um 503, se a loja estivesse com o teto cheio. Ver `createQuoteMemory`.
   */
  memory: QuoteMemory;
  /**
   * A sacola e o cupom digitado, para a cotacao poder responder o desconto.
   *
   * Opcional porque esta tela precisa continuar cotando um endereco sozinha
   * (o teste dela monta a tela sem sacola nenhuma); ausente, a cotacao sai sem
   * `subtotalCents` e o servidor nao aplica cupom — que e exatamente o
   * comportamento certo para uma tela que nao teria como mostrar o desconto.
   */
  cart?: { subtotalCents: number; couponCode: string | null; items?: Array<{ productId: string; quantity: number }> };
  /** Kill switch autoritativo; sem ele nem GPS, pino ou imagem externa montam. */
  allowMap: boolean;
  allowPickup?: boolean;
  confirmLabel?: string;
  /** Prazo da casa ("30–45 min"), para a ficha "Chega em" quando a cotacao nao traz minutos. */
  etaFallback?: string;
  savedAddresses?: SavedAddress[];
  onSelectAddress?: (address: SavedAddress) => void;
  onNewAddress?: () => void;
  onConfirm: (form: AddressForm, quote: Quote) => void;
  onPickup: () => void;
}) {
  const [form, setForm] = useState<AddressForm>(() => ({
    ...(initial ?? EMPTY_ADDRESS_FORM),
    postalCode: (initial?.postalCode ?? "").replace(/\D/g, "").slice(0, 8),
  }));
  const [editingAddress, setEditingAddress] = useState(false);
  /** "Trocar" reabre o CEP; o 8o digito de um CEP novo fecha de novo. */
  const [cepOpen, setCepOpen] = useState(false);
  const pickingAddress = savedAddresses.length > 0 && !editingAddress;
  useEffect(() => { setForm({ ...(initial ?? EMPTY_ADDRESS_FORM), postalCode: (initial?.postalCode ?? "").replace(/\D/g, "").slice(0, 8) }); }, [initial]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quotedKey, setQuotedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // `pickup` marca os erros que NAO se resolvem insistindo: quando a saida e
  // trocar de modalidade, a tela oferece o botao junto da frase em vez de
  // deixar o cliente adivinhar.
  const [error, setError] = useState<{
    title: string;
    hint?: string;
    pickup?: boolean;
    /** A saida e recarregar a loja, e nao insistir nem trocar de modalidade. */
    reload?: boolean;
    /** Explicit retry of a failed location lookup, never an automatic loop. */
    retry?: boolean;
  } | null>(null);
  const [locating, setLocating] = useState(false);
  /** "Nao sei o CEP" aberto: troca o campo do CEP pela saida dos Correios. */
  const [noPostal, setNoPostal] = useState(false);
  // Ponto de referencia: fica atras de um link (prototipo v6), mas abre sozinho se ja tem texto.
  const [showReference, setShowReference] = useState(() => Boolean(initial?.reference));
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const [reviewedAddress, setReviewedAddress] = useState<string | null>(null);
  const reviewRef = useRef<HTMLDivElement | null>(null);
  const locationAttempt = useRef(0);
  const mapAllowedRef = useRef(allowMap);
  mapAllowedRef.current = allowMap;
  useEffect(() => () => { locationAttempt.current += 1; attempt.current += 1; }, []);

  // Uma cotacao pode chegar depois de outra mais nova ter saido. Sem este
  // contador a resposta velha sobrescreveria a taxa que o cliente esta vendo.
  const attempt = useRef(0);
  const formRef = useRef(form);
  useEffect(() => {
    formRef.current = form;
  }, [form]);

  // O que ja foi PERGUNTADO ao servidor, mesmo que a resposta tenha falhado.
  // E o que impede o blur de repetir a mesma cotacao: sem isso, sair e voltar
  // ao campo do numero queimaria uma consulta paga por toque.
  const askedRef = useRef<string | null>(null);
  useEffect(() => {
    attempt.current += 1; askedRef.current = null;
    setQuote(null); setQuotedKey(null); setError(null); setLoading(false);
  }, [account?.customerContextRef, account?.token, memory]);
  const postalRef = useRef<HTMLInputElement | null>(null);
  const numberRef = useRef<HTMLInputElement | null>(null);
  const outOfRangeRef = useRef<HTMLDivElement | null>(null);

  const patch = useCallback((fields: Partial<AddressForm>) => {
    const previous = formRef.current;
    const next = { ...previous, ...fields };
    if (fields.pin) {
      locationAttempt.current += 1;
      setLocating(false);
      setLocationNote(null);
    }
    if (previous.postalCode !== next.postalCode || previous.number !== next.number || previous.withoutNumber !== next.withoutNumber) {
      // A point chosen for one house cannot silently confirm another house.
      // Complement/reference edits preserve the selected entrance.
      next.pin = null;
      next.gps = null;
      locationAttempt.current += 1;
      setLocating(false);
      setLocationNote(null);
      setReviewedAddress(null);
    }
    if (quoteKeyOf(previous) !== quoteKeyOf(next)) {
      // Editing the destination invalidates an in-flight result immediately,
      // even before the next number blur starts another lookup.
      attempt.current += 1;
      askedRef.current = null;
      setLoading(false);
      setQuote(null);
      setQuotedKey(null);
      setError(null);
    }
    formRef.current = next;
    setForm(next);
  }, []);

  useEffect(() => {
    if (allowMap) return;
    // Revogacao durante a sessao: escondido nao significa removido. Apague as
    // coordenadas, invalide a cotacao e interrompa qualquer resposta em voo
    // para que um PIN/GPS antigo nao reapareca no proximo request.
    attempt.current += 1;
    locationAttempt.current += 1;
    askedRef.current = null;
    setForm((current) =>
      current.pin || current.gps
        ? { ...current, pin: null, gps: null }
        : current,
    );
    setQuote(null);
    setQuotedKey(null);
    setLocationNote(null);
    setLocating(false);
    setLoading(false);
  }, [allowMap]);

  /*
   * A SACOLA E LIDA DE UMA REF, e nao das dependencias de `runQuote`.
   *
   * `runQuote` precisa continuar ESTAVEL: o disparo automatico da cotacao
   * depende disso para nao re-cotar a cada render. Pondo `cart` nas
   * dependencias, cada toque no "+" da sacola recriaria o callback, o efeito
   * dispararia, e o cliente que ajusta a quantidade cinco vezes queimaria cinco
   * consultas PAGAS da filial — ate a loja parar de conseguir cotar entrega
   * para quem chegasse depois. A ref entrega o valor mais recente sem entrar na
   * identidade do callback.
   */
  const cartRef = useRef(cart);
  cartRef.current = cart;

  const runQuote = useCallback(
    async (current: AddressForm): Promise<Quote | null> => {
      if (!addressComplete(current)) return null;
      const mine = ++attempt.current;
      const key = keyOf(current, allowMap);
      askedRef.current = quoteKeyOf(current, allowMap);
      setLoading(true);
      try {
        const result = await memory.quote(
          (request) => account ? import('../api-customer').then(({ apiCustomer }) => apiCustomer.quote(slug, account, request)) : api.quote(slug, request),
          payloadOf(current, cartRef.current, allowMap),
        );
        if (mine !== attempt.current) return null;
        setQuote(result);
        setQuotedKey(key);
        setError(null);
        return result;
      } catch (caught) {
        if (mine !== attempt.current) return null;
        // Some da TELA — nao da memoria da sessao. Exibir uma taxa que o
        // servidor acabou de nao confirmar seria mentira; jogar fora o token
        // que ele continua honrando por 30 minutos seria fechar a unica porta
        // de volta. Sao tempos de vida diferentes, e por isso variaveis
        // diferentes: ver a prop `memory`.
        setQuote(null);
        setQuotedKey(null);
        if (caught instanceof ShopError) {
          // Sem numero a cotacao nao tem como fechar. Isso e um passo que
          // falta, nao um erro — e a frase precisa dizer exatamente isso.
          if (isStaleCartSession(caught)) {
            // A memoria ja tentou renovar a sessao e refazer a cotacao uma
            // vez; chegar aqui significa que aquilo nao bastou. A dica NAO
            // manda conferir o CEP — o endereco esta certo, quem envelheceu
            // foi a pagina.
            setError({
              title: t.address.staleSession,
              hint: t.address.staleSessionHint,
              reload: true,
            });
          } else if (caught.status === 400 && !current.number.trim()) {
            setError({ title: t.address.needNumber });
          } else if (caught.status === 404) {
            setError({
              title: t.address.postalCodeUnknown,
              hint: t.address.postalCodeUnknownHint,
            });
          } else if (caught.status === 429) {
            // A janela deste teto e de DEZ minutos. A frase antiga mandava
            // "aguarde alguns segundos": o cliente obedecia, falhava de novo e
            // desistia achando que o site tinha quebrado. Quando o servidor
            // declara `Retry-After`, e o numero DELE que vai para a tela; sem
            // declaracao, a frase nao inventa tempo nenhum.
            setError({
              title: t.address.quoteTooMany,
              hint:
                caught.retryAfterSeconds === null
                  ? t.address.quoteTooManyHint
                  : t.address.quoteTooManyWait(
                      describeWait(caught.retryAfterSeconds),
                    ),
              pickup: true,
            });
          } else if (caught.code === "DELIVERY_LOCATION_UNAVAILABLE") {
            setError({
              title: t.address.locationUnavailable,
              hint: t.address.locationUnavailableHint,
              retry: true,
            });
          } else if (caught.status === 503) {
            // Teto agregado da LOJA (DELIVERY_QUOTE_QUOTA_EXCEEDED). Quando o
            // servidor consegue reaproveitar a cotacao anterior deste cliente
            // ele responde 200 e nem chega aqui; este ramo e o caso em que nao
            // havia cotacao anterior compativel — endereco diferente do ja
            // cotado, ou primeira cotacao da sessao. Voltar ao endereco
            // anterior AINDA reaproveita: o token nao foi apagado por este
            // erro. A saida oferecida e a retirada porque insistir no MESMO
            // endereco novo so gastaria o tempo do cliente.
            setError({
              title: caught.userMessage ?? t.address.quotaExhausted,
              hint: t.address.quotaExhaustedHint,
              pickup: true,
            });
          } else if (caught.status === 0) {
            setError({ title: t.errors.network, hint: t.errors.networkHint });
          } else {
            // A frase do servidor e escrita para o cliente final quando
            // existe (`userMessage`); sem ela, o generico — nunca a string de
            // transporte ("unavailable") que `message` carrega para o log.
            setError({
              title: caught.userMessage ?? t.address.quoteFailed,
              hint: t.address.quoteFailedHint,
            });
          }
        }
        return null;
      } finally {
        if (mine === attempt.current) setLoading(false);
      }
    },
    // `memory` e o MESMO objeto por toda a sessao (o App o cria uma vez),
    // entao `runQuote` continua estavel — o efeito de disparo automatico
    // depende disso para nao re-cotar a cada render.
    [slug, memory, allowMap, account],
  );

  /**
   * O disparo automatico agora e por CONCLUSAO, nao por pausa de digitacao.
   *
   * Antes toda mudanca de CEP, numero, pino ou GPS agendava uma cotacao 420 ms
   * depois de o dedo parar. Digitar "1578" com uma hesitacao no meio ja eram
   * duas consultas; corrigir o numero, quatro. O teto do servidor e de 20 por
   * IP a cada dez minutos e a cota paga da loja e de 240 por hora — o cliente
   * queimava o orcamento de um endereco so e depois levava um bloqueio que nao
   * era dele.
   *
   * Aqui sobram os gatilhos que sao DECISAO e nao rascunho: o CEP completo (8
   * digitos e um fato, nao uma pausa), o pino confirmado e a leitura de GPS. O
   * numero da casa saiu daqui e passou a cotar no BLUR — ver o campo. O debounce
   * continua curto porque estes tres ja nao repetem.
   */
  const autoKey = JSON.stringify([
    form.postalCode,
    form.withoutNumber,
    allowMap ? form.pin : null,
    allowMap ? form.gps : null,
  ]);

  useEffect(() => {
    if (!addressComplete(form)) return;
    if (askedRef.current === quoteKeyOf(formRef.current, allowMap)) return;
    const timer = setTimeout(() => {
      // A number blur may have already quoted while this timer was pending.
      if (askedRef.current === quoteKeyOf(formRef.current, allowMap)) return;
      void runQuote(formRef.current);
    }, 420);
    return () => clearTimeout(timer);
    // `autoKey` resume as dependencias que importam; `form` inteiro re-cotaria
    // a cada tecla do complemento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoKey, runQuote]);

  /**
   * Cota quando o cliente TERMINA o numero.
   *
   * Sair do campo e o sinal mais barato de "acabei de digitar" que existe no
   * celular: ele acontece ao tocar no proximo campo, no botao ou em qualquer
   * lugar da tela. Uma cotacao por numero digitado, em vez de uma por hesitacao.
   */
  function quoteOnBlur() {
    const current = formRef.current;
    if (
      current.postalCode.length !== 8 ||
      (!current.withoutNumber && !current.number.trim())
    )
      return;
    if (askedRef.current === quoteKeyOf(current, allowMap)) return;
    void runQuote(current);
  }

  // O mesmo botao com e sem o painel "Nao sei o CEP" (o painel nao o esconde).
  const locationButton = allowMap ? (
    <button type="button" className="shop-adalt" onClick={requestLocation} disabled={locating}>
      {locating ? t.address.locating : t.address.useLocation}
    </button>
  ) : null;

  function requestLocation() {
    if (!allowMap || locating) return;
    if (!("geolocation" in navigator)) {
      setLocationNote(t.address.locationFailed);
      return;
    }
    setLocating(true);
    const request = ++locationAttempt.current;
    setLocationNote(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!mapAllowedRef.current || request !== locationAttempt.current) return;
        setLocating(false);
        setLocationNote(t.address.locationDone);
        patch({
          gps: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracyMeters: position.coords.accuracy,
          },
          // A leitura nova manda: um pino antigo, arrastado para outro lugar,
          // venceria o GPS na hierarquia do servidor.
          pin: null,
        });
      },
      (failure) => {
        if (!mapAllowedRef.current || request !== locationAttempt.current) return;
        setLocating(false);
        // Negar a permissao NAO trava nada: o endereco digitado ja basta. Sem
        // insistencia e sem segunda tentativa automatica.
        setLocationNote(
          failure.code === failure.PERMISSION_DENIED
            ? t.address.locationDenied
            : t.address.locationFailed,
        );
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }

  const inSync = quote !== null && quotedKey === keyOf(form, allowMap);
  const withinRange = quote?.delivery.withinRange ?? false;
  const complete = addressComplete(form);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (loading || !complete) return;
    const submitted = formRef.current;

    // A confirmacao SEMPRE termina com um token que corresponde ao que esta na
    // tela. Complemento e referencia digitados depois da ultima cotacao entram
    // aqui — sao eles que o entregador le na porta.
    const fresh = inSync ? quote : await runQuote(submitted);
    if (!fresh || !fresh.delivery.withinRange) return;
    // Notes do not change the delivery fee, but they still belong to the signed
    // request. Editing them while confirming must never submit the old draft.
    if (keyOf(submitted, allowMap) !== keyOf(formRef.current, allowMap)) return;
    if (!fresh.precision.preciseEnough && reviewedAddress !== quoteKeyOf(submitted, allowMap)) {
      reviewRef.current?.scrollIntoView({ block: "center" });
      reviewRef.current?.querySelector<HTMLInputElement>("input")?.focus();
      return;
    }
    onConfirm(submitted, fresh);
  }

  const resolved = quote?.address;
  const distanceKm =
    quote && quote.delivery.distanceMeters > 0
      ? (quote.delivery.distanceMeters / 1000).toFixed(1).replace(/\.0$/, "").replace(".", ",")
      : null;

  /*
   * A FOLHA 2.0 (prototipo v6): o CEP grande primeiro, o resto aparece quando
   * ele fica completo. O 8o digito leva o foco ao numero — a cotacao continua
   * sendo a UNICA porta que resolve rua, taxa e prazo, e ela precisa do
   * numero (o servidor recusa sem ele); por isso a rua nao aparece antes do
   * numero, e o rodape diz exatamente o que falta: "Falta so o numero".
   */
  const postalDone = form.postalCode.length === 8;
  const showHouse = postalDone || form.number.length > 0 || form.withoutNumber || Boolean(resolved);
  const postalLeft = form.postalCode.length > 0 && !postalDone ? 8 - form.postalCode.length : 0;
  const postalError = error?.title === t.address.postalCodeUnknown;
  const etaMinutes = quote && withinRange ? quote.delivery.etaMinutes : null;
  /*
   * ENDERECO ACHADO (prototipo v7): a folha troca de cara. O CEP, a dica e os
   * atalhos saem; o mapa sobe para o topo e fica so o que falta decidir —
   * numero, complemento, taxa e prazo — cabendo na tela sem rolar. "Trocar"
   * devolve o CEP. Fora da area continua com o desenho proprio dela.
   */
  const realMap = Boolean(allowMap && quote?.coordinate && MAPBOX_TOKEN);
  const settled = Boolean(resolved) && postalDone && !cepOpen && !noPostal && !pickingAddress && !(quote && !withinRange);
  const mapOnTop = settled && savedAddresses.length === 0 && (realMap || Boolean(distanceKm));
  const reopenPostal = () => setCepOpen(true);
  // O campo so existe depois do render: o foco vai num efeito, nao no clique.
  useEffect(() => { if (cepOpen) { postalRef.current?.focus(); postalRef.current?.select(); } }, [cepOpen]);

  return (
    /*
     * SO EXISTE DENTRO DA FOLHA (R3, C8, 03/10/2026). Os dois lugares que
     * montam esta tela — a folha de endereco do App e o editor da conta — sao
     * folhas com titulo e "fechar" proprios. O formulario nao e um segundo
     * `main`: o da tela de baixo continua sendo o unico.
     */
    <form
      aria-label={t.address.title}
      className={`shop-wrap shop-address shop-address--sheet shop-address--v6${settled ? " is-found" : ""}${mapOnTop ? " is-maptop" : ""}`}
      onSubmit={handleSubmit}
      noValidate
    >
      <div className="shop-address__body">
        {/* Os enderecos salvos vem NO TOPO: quem ja pediu toca e pronto. */}
        {savedAddresses.length && onSelectAddress && onNewAddress ? <>
          <p className="shop-adsaved__label">{ADDRESS_COPY.saved}</p>
          <SavedAddressChoices addresses={savedAddresses} selected={initial} disabled={loading} onSelect={address => { setEditingAddress(false); onSelectAddress(address); }} onNew={() => { setEditingAddress(true); onNewAddress(); }} />
        </> : null}
        {pickingAddress && initial ? <button type="button" className="shop-account__edit" onClick={() => setEditingAddress(true)}>Editar este endereço</button> : null}

        {/* O passo que evita o erro mais caro da operacao: entregar na porta
            errada. O quadro so aparece quando ha coordenada — sem ela, o mapa
            mentiria. Fica NO TOPO, como no prototipo v7: sem cartao e sem
            titulo visivel; "Ajustar ponto" mora dentro do mapa. */}
        {realMap && quote?.coordinate ? (
          <section className="shop-admap" hidden={pickingAddress}>
            <h2 className="shop-sr">{t.address.pinTitle}</h2>
            <PinConfirm
              center={quote.coordinate}
              preciseEnough={quote.precision.preciseEnough}
              label={withinRange && distanceKm ? `${distanceKm} km` : null}
              onPin={(coordinate) => patch({ pin: coordinate })}
            />
          </section>
        ) : null}

        <section className="shop-co__block shop-adbox" hidden={pickingAddress}>
          {settled ? null : <p className="shop-adbox__hint">{loading && !resolved ? t.address.looking : t.address.postalCodeHint}</p>}

          {settled ? null : noPostal ? (
            /*
             * "NAO SEI O CEP": a loja nao tem busca por rua (o servidor so
             * resolve endereco pelo CEP, de proposito — ver `QuoteRequest`).
             * A saida honesta e a busca oficial dos Correios, numa aba nova,
             * e voltar com o numero; a localizacao do aparelho ajuda a marcar
             * a porta, mas nao substitui o CEP.
             */
            <div className="shop-adnocep shop-step-in" role="group" aria-label={ADDRESS_COPY.noCep}>
              <strong>{ADDRESS_COPY.noCepTitle}</strong>
              <p>{ADDRESS_COPY.noCepHint}</p>
              <a className="shop-btn shop-btn--ghost" href={CORREIOS_CEP_URL} target="_blank" rel="noreferrer">{ADDRESS_COPY.noCepLink}</a>
              <button type="button" className="shop-adlink" onClick={() => { setNoPostal(false); requestAnimationFrame(() => postalRef.current?.focus()); }}>{ADDRESS_COPY.noCepBack}</button>
              {/* "Minha localizacao" continua aqui: quem nao sabe o CEP e
                  justamente quem mais precisa marcar a porta pelo aparelho. */}
              {locationButton ? <div className="shop-adrow">{locationButton}</div> : null}
            </div>
          ) : <>
            <label className={postalError ? "shop-cepbox is-error" : "shop-cepbox"}>
              <Icon name="pin" />
              <span className="shop-sr">{t.address.postalCodeLabel}</span>
              <input
                ref={postalRef}
                type="text"
                inputMode="numeric"
                autoComplete="postal-code"
                enterKeyHint="next"
                value={maskPostalCode(form.postalCode)}
                maxLength={9}
                aria-invalid={
                  form.postalCode.length > 0 && form.postalCode.length !== 8
                }
                onChange={(event) => {
                  const postalCode = event.target.value.replace(/\D/g, "").slice(0, 8);
                  const reached = postalCode.length === 8 && formRef.current.postalCode.length !== 8;
                  patch({ postalCode });
                  if (reached) setCepOpen(false);
                  // O 8o digito e um FATO: o proximo campo que falta recebe o foco.
                  if (reached && !formRef.current.withoutNumber && !formRef.current.number.trim()) {
                    requestAnimationFrame(() => numberRef.current?.focus({ preventScroll: true }));
                  }
                }}
                placeholder={t.address.postalCodePlaceholder}
              />
              <span className="shop-cepbox__left" aria-hidden="true">{postalLeft ? ADDRESS_COPY.cepLeft(postalLeft) : ""}</span>
            </label>
            <div className="shop-adrow">
              {locationButton}
              <button type="button" className="shop-adalt" onClick={() => setNoPostal(true)}>{ADDRESS_COPY.noCep}</button>
            </div>
          </>}

          {locationNote ? (
            <p className="shop-note" role="status">
              {locationNote}
            </p>
          ) : null}

          {/* Rua, bairro e cidade sao do SERVIDOR: e o texto que vai para o
              ticket. Mostrar em campo editavel faria o cliente corrigir uma
              coisa que o entregador nunca veria. Confirmada, ela vira o
              cartao verde, com "Trocar" levando de volta ao CEP. */}
          {resolved && withinRange && distanceKm && !realMap ? <MapCard label={ADDRESS_COPY.mapNear(distanceKm, etaMinutes)} /> : null}
          {resolved ? (
            <div className={quote && !withinRange ? "shop-adfound is-out shop-step-in" : "shop-adfound shop-step-in"}>
              <span className="shop-adfound__ck" aria-hidden="true"><Icon name={quote && !withinRange ? "alert" : "check"} /></span>
              <p className="shop-resolved shop-adfound__t" role="status">
                <strong>{resolved.street ? `${resolved.street}, ${form.withoutNumber ? "S/N" : form.number.trim()}` : resolved.district}</strong>
                <small>
                  {resolved.street ? `${resolved.district} · ` : ""}
                  <span className="shop-resolved__city">
                    {resolved.city} · {resolved.state}
                  </span>
                </small>
              </p>
              <button type="button" className="shop-adfound__go" onClick={reopenPostal}>{ADDRESS_COPY.change}</button>
            </div>
          ) : null}

          <div className="shop-adhouse" hidden={!showHouse}>
            <div className="shop-adtwo">
              <label className="shop-field">
                <span className="shop-field__label">{t.address.numberLabel}</span>
                <input
                  ref={numberRef}
                  type="text"
                  inputMode="numeric"
                  enterKeyHint="next"
                  value={form.number}
                  maxLength={12}
                  required={!form.withoutNumber}
                  disabled={form.withoutNumber}
                  onChange={(event) =>
                    patch({ number: event.target.value.slice(0, 12) })
                  }
                  onBlur={quoteOnBlur}
                  placeholder={t.address.numberPlaceholder}
                />
              </label>

              <label className="shop-field">
                {/* So "Complemento", como no prototipo: o exemplo no campo ja diz que e opcional. */}
                <span className="shop-field__label">{t.address.complementLabel}</span>
                <input
                  type="text"
                  value={form.complement}
                  maxLength={60}
                  onChange={(event) => patch({ complement: event.target.value })}
                  placeholder={t.address.complementPlaceholder}
                />
              </label>
            </div>

            {/* A caixa continua NATIVA (leitor de tela e teclado de graca); a
                roupa de chip e do CSS. */}
            <label className="shop-check shop-address__without-number shop-adsn">
              <input
                type="checkbox"
                checked={form.withoutNumber}
                onChange={(event) =>
                  patch({
                    withoutNumber: event.target.checked,
                    number: event.target.checked ? "S/N" : "",
                  })
                }
              />
              <span>{ADDRESS_COPY.noNumber}</span>
            </label>

            {showReference ? <label className="shop-field">
              <span className="shop-field__label">
                {t.address.referenceLabel}{" "}
                <span className="shop-field__optional">
                  {t.address.complementOptional}
                </span>
              </span>
              <input
                type="text"
                value={form.reference}
                maxLength={120}
                onChange={(event) => patch({ reference: event.target.value })}
                placeholder={t.address.referencePlaceholder}
              />
              <p className="shop-field__hint">{t.address.referenceHint}</p>
            </label> : <button type="button" className="shop-adlink shop-adref" onClick={() => setShowReference(true)}><Icon name="plus" />{ADDRESS_COPY.referenceAdd}</button>}
          </div>
        </section>

        {quote && !quote.precision.preciseEnough ? (
          <div className="shop-co__block" ref={reviewRef}>
            <p className="shop-field__hint" role="status">{t.address.approximateReviewHint}</p>
            <label className="shop-check">
              <input
                type="checkbox"
                checked={reviewedAddress === quoteKeyOf(form, allowMap)}
                onChange={(event) => setReviewedAddress(event.target.checked ? quoteKeyOf(form, allowMap) : null)}
              />
              <span>{t.address.approximateReview}</span>
            </label>
          </div>
        ) : null}

        {/*
          O CARTAO DE COTACAO tem lugar RESERVADO desde o primeiro render
          (licao de CLS): quando a taxa chega, ela entra no espaco que sempre
          foi dela. Tres estados na MESMA caixa: aguardando (as duas fichas
          com o slot, shimmer so com cotacao em voo), cotado (taxa no ticker +
          prazo) e fora da area — que agora poe a RETIRADA como acao
          principal, gratis, em vez de um aviso vermelho com um botao fantasma.
        */}
        <section
          className={
            quote && !withinRange ? "shop-quote is-danger" : "shop-quote"
          }
          role="status"
          hidden={!postalDone && !quote}
        >
          {quote && !withinRange ? (
            <div className="shop-adout shop-step-in" ref={outOfRangeRef} tabIndex={-1}>
              {distanceKm ? <span className="shop-adout__km" aria-hidden="true">{distanceKm} km</span> : null}
              <strong>{allowPickup ? ADDRESS_COPY.outTitle : t.address.outOfRange}</strong>
              <p>
                {distanceKm ? <>{t.address.outOfRangeDistance(distanceKm)} </> : null}
                {allowPickup ? t.address.outOfRangeHint : t.address.outOfRangeDeliveryOnly}
              </p>
              {allowPickup ? <button
                type="button"
                className="shop-btn shop-btn--primary shop-adout__pickup"
                onClick={onPickup}
              >
                <span>{ADDRESS_COPY.outPickup}</span>
                <strong>{ADDRESS_COPY.free}</strong>
              </button> : null}
              <button type="button" className="shop-adlink" onClick={() => { postalRef.current?.focus(); postalRef.current?.select(); }}>{ADDRESS_COPY.retryCep}</button>
            </div>
          ) : (
            <>
              <div className="shop-adquote">
                <div className="shop-quote__row">
                  <span>{t.address.feeLabel}</span>
                  {quote && withinRange ? (
                    // O papel de preco + ticker: quando uma re-cotacao muda a
                    // taxa, so os digitos que mudaram rolam.
                    <strong className="shop-price shop-step-in">
                      <PriceTicker
                        value={money(quote.delivery.feeCents, {
                          currency,
                          locale,
                        })}
                      />
                    </strong>
                  ) : (
                    <span
                      className={
                        loading ? "shop-quote__slot is-live" : "shop-quote__slot"
                      }
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className="shop-quote__row">
                  <span>{ADDRESS_COPY.etaTile}</span>
                  {etaMinutes ? (
                    <strong className="shop-step-in">{ADDRESS_COPY.etaValue(etaMinutes)}</strong>
                  ) : quote && withinRange && etaFallback ? (
                    <strong className="shop-step-in">{etaFallback}</strong>
                  ) : (
                    <span
                      className={
                        loading ? "shop-quote__slot is-live" : "shop-quote__slot"
                      }
                      aria-hidden="true"
                    />
                  )}
                </div>
              </div>
            </>
          )}
        </section>

        {error ? (
          <div className="shop-error" role="alert">
            <strong>{error.title}</strong>
            {error.hint ? <> {error.hint}</> : null}
            {error.retry ? (
              <div>
                <button
                  type="button"
                  className="shop-btn shop-btn--ghost shop-mt-3"
                  disabled={loading || !complete}
                  onClick={() => { void runQuote(formRef.current); }}
                >
                  {loading ? t.address.confirming : t.address.quoteRetry}
                </button>
              </div>
            ) : null}
            {error.reload ? (
              // Recarregar e a unica saida que resolve, e ela e SEGURA: a
              // sacola vive no aparelho e o endereco tambem.
              <div>
                <button
                  type="button"
                  className="shop-btn shop-btn--ghost shop-mt-3"
                  onClick={() => location.reload()}
                >
                  {t.address.reload}
                </button>
              </div>
            ) : null}
            {error.pickup && allowPickup ? (
              // O teto de consultas e da LOJA. Sem esta saida, o cliente que
              // ja escolheu a comida perderia o pedido por um limite que nao e
              // dele.
              <div>
                <button
                  type="button"
                  className="shop-btn shop-btn--ghost shop-mt-3"
                  onClick={onPickup}
                >
                  {t.address.switchToPickup}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="shop-bar" hidden={pickingAddress && !initial}>
        <div className="shop-bar__inner">
          {/*
            Bloqueio EXPLICADO: o slot do CTA vira a frase que diz o que falta
            — e LEVA ate ela. Com o CEP completo, a frase e a do prototipo:
            "Falta so o numero".
          */}
          {!complete ? (
            <button
              type="button"
              className="shop-btn shop-btn--blocked"
              onClick={() => {
                // Leva ao campo que FALTA, e nao ao primeiro da tela.
                const alvo = postalDone ? numberRef : postalRef;
                if (!postalDone) setNoPostal(false);
                alvo.current?.scrollIntoView({ block: "center" });
                alvo.current?.focus();
              }}
              aria-label={t.address.needPostalCodeAction}
            >
              {postalDone ? ADDRESS_COPY.numberMissing : t.address.needPostalCode}
              <BlockedArrow />
            </button>
          ) : quote && !withinRange ? (
            <button
              type="button"
              className="shop-btn shop-btn--blocked"
              onClick={() => {
                // A saida ja existe na tela — "Retirar na loja" dentro do
                // aviso. O toque leva ate ela em vez de decidir pelo cliente.
                outOfRangeRef.current?.scrollIntoView({ block: "center" });
                outOfRangeRef.current?.focus();
              }}
              aria-label={t.address.outOfRangeAction}
            >
              {t.address.outOfRange}
              <BlockedArrow />
            </button>
          ) : (
            <button
              type="submit"
              className="shop-btn shop-btn--primary"
              disabled={loading}
            >
              {loading ? t.address.confirming : confirmLabel ?? t.address.confirm}
              <span className="shop-btn__spacer" />
              <Icon name="chevron-right" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

/* ── Confirmacao do pino ────────────────────────────────────────────────── */

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN as
  string | undefined;

/** Largura logica pedida a API estatica. A conversao de pixel depende dela. */
const MAP_WIDTH = 640;
const MAP_HEIGHT = 360;
const MAP_ZOOM = 17;
/**
 * Limite do arrasto, em fracao da imagem RENDERIZADA.
 *
 * A imagem cresce 130% no modo ajuste, entao sobra 15% do quadro de cada lado —
 * que e 15/130 = 11,5% da imagem. Passar disso descobriria a borda e deixaria
 * uma tira vazia no lugar do mapa. Da uns 200 m por vez; confirmar recentraliza
 * e permite continuar de la.
 */
const PAN_LIMIT = 0.11;
const KEY_STEP = 16;

/**
 * Pixel arrastado vira coordenada, em Mercator.
 *
 * Nao ha biblioteca de mapa nesta pagina de proposito: o Mapbox GL sozinho
 * passa de 200 KiB comprimido, mais do que o app inteiro. Uma imagem estatica e
 * vinte linhas de projecao entregam o mesmo resultado operacional — o cliente
 * ve onde o entregador vai parar e corrige.
 */
function panToCoordinate(
  center: Coordinate,
  dx: number,
  dy: number,
  renderedWidth: number,
  zoom: number,
) {
  // Quanto o navegador esticou a imagem: 1 px de tela nao e 1 px do mapa.
  const scale = renderedWidth / MAP_WIDTH || 1;
  // Static Images usa a grade vetorial de 512px, nao a raster de 256px.
  // @2x muda apenas a densidade; `scale` ja inclui o tamanho CSS/ajuste.
  // https://github.com/mapbox/geo-viewport#tile-sizes
  const world = 512 * 2 ** zoom;
  const x = ((center.longitude + 180) / 360) * world;
  const sinLatitude = Math.sin((center.latitude * Math.PI) / 180);
  const y =
    (0.5 - Math.log((1 + sinLatitude) / (1 - sinLatitude)) / (4 * Math.PI)) *
    world;

  // Arrastar a imagem para a direita move o centro para OESTE.
  const nextX = x - dx / scale;
  const nextY = y - dy / scale;

  const longitude = (nextX / world) * 360 - 180;
  const latitude =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * nextY) / world))) * 180) / Math.PI;
  return { latitude, longitude };
}

function PinConfirm({
  center,
  preciseEnough,
  label,
  onPin,
}: {
  center: Coordinate;
  preciseEnough: boolean;
  /** "2,4 km do restaurante", no canto do mapa. */
  label?: string | null;
  onPin: (coordinate: Coordinate) => void;
}) {
  const [zoom, setZoom] = useState(preciseEnough ? MAP_ZOOM : 14);
  // Mora AQUI porque trocar o zoom remonta o `PinMap` (a imagem e outra): o
  // modo ajuste tem de sobreviver a isso.
  const [adjusting, setAdjusting] = useState(false);
  // O tema da loja prevalece sobre o aparelho; sem escolha explicita, usamos
  // a preferencia do sistema. O estilo fica estavel durante este passo.
  const dark = useMemo(() => {
    if (typeof document !== "undefined") {
      const theme = document.documentElement.dataset.theme;
      if (theme === "dark") return true;
      if (theme === "light") return false;
    }
    return (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches
    );
  }, []);

  const source = MAPBOX_TOKEN
    ? `https://api.mapbox.com/styles/v1/mapbox/${dark ? "dark-v11" : "streets-v12"}/static/${center.longitude.toFixed(6)},${center.latitude.toFixed(6)},${zoom},0/${MAP_WIDTH}x${MAP_HEIGHT}@2x?access_token=${encodeURIComponent(MAPBOX_TOKEN)}`
    : null;

  // Cada centro tem seu proprio load/erro/arrasto. A cotacao pode atualizar
  // este componente sem desmonta-lo: nao reutilize pino ou imagem anteriores.
  //
  // SEM TOKEN, SEM O CODIGO DO MAPA (10/10/2026). O perfil de release grava o
  // token vazio: `source` e `null` no build e o `PinMap` so desenhava o quadro
  // abaixo — mas o arrasto, a projecao e a queda do pino viajavam no pedaco
  // assim mesmo. Com o ramo AQUI, o minificador corta o `PinMap` inteiro
  // quando nao ha token; o DOM do caso sem mapa e o mesmo de antes.
  return (
    <div>
    {source ? <PinMap
      key={`${source}:${center.latitude}:${center.longitude}`}
      source={source}
      center={center}
      preciseEnough={preciseEnough}
      zoom={zoom}
      label={label ?? null}
      adjusting={adjusting}
      setAdjusting={setAdjusting}
      onPin={onPin}
    /> : (
      <div
        key={`${source}:${center.latitude}:${center.longitude}`}
        className="shop-pin shop-step-in"
        role="group"
        aria-label={t.address.pinTitle}
        tabIndex={-1}
      >
        <MapAbsent />
      </div>
    )}
    {/* O zoom acompanha o ajuste; no ponto APROXIMADO ele fica sempre a mao, para achar a rua. */}
    {source && (adjusting || !preciseEnough) ? <div className="shop-pin__actions" aria-label={t.address.mapZoom}>
      <button type="button" className="shop-btn shop-btn--ghost" disabled={zoom <= 12} onClick={() => setZoom(current => Math.max(12, current - 1))}>{t.address.mapZoomOut}</button>
      <button type="button" className="shop-btn shop-btn--ghost" disabled={zoom >= 19} onClick={() => setZoom(current => Math.min(19, current + 1))}>{t.address.mapZoomIn}</button>
    </div> : null}
    </div>
  );
}

/**
 * Sem token ou com erro de imagem, o endereco em texto continua disponivel;
 * nao mostre um pino sobre um mapa que nao carregou.
 */
function MapAbsent() {
  return (
    <div className="shop-map--absent" role="status">
      <Icon name="map-off" />
      <p>{t.address.mapUnavailable}</p>
    </div>
  );
}

function PinMap({
  source,
  center,
  preciseEnough,
  zoom,
  label,
  adjusting,
  setAdjusting,
  onPin,
}: {
  source: string | null;
  center: Coordinate;
  preciseEnough: boolean;
  zoom: number;
  label: string | null;
  adjusting: boolean;
  setAdjusting: (next: boolean) => void;
  onPin: (coordinate: Coordinate) => void;
}) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  /*
   * O MAPA SO EXISTE SE A IMAGEM CHEGAR (Onda Beleza, diretiva 9).
   *
   * `mapFailed`: o provedor fora do ar, token revogado, rede — antes o quadro
   * ficava com o icone de imagem quebrada e o pino flutuando no vazio, que e
   * pior que mapa nenhum. Falhou, o quadro inteiro some e entra o MESMO
   * fallback textual do caso sem token (`t.address.mapUnavailable`).
   *
   * `mapLoaded`: o pino so RENDERIZA com a imagem carregada — e a amarra do
   * estado de load que a queda do pino (Onda 4) ja usava por evento.
   */
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [imageAttempt, setImageAttempt] = useState(0);
  const pinRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const markRef = useRef<SVGSVGElement | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  /**
   * O PINO CAI quando a imagem do mapa chega ou troca (Onda 4): translateY de
   * -12px ate o lugar, com um squash sutil (scaleY 1.06→1) assentando na
   * ponta — transform apenas, spring so na entrada, tokens lidos NA HORA.
   * Movimento reduzido: nada anima — o estado final E o CSS base, entao o
   * pino ja esta posicionado. Os keyframes REPETEM o transform de repouso
   * (`translate(-50%, -100%)`) porque o WAAPI substitui, nao soma.
   */
  function dropMark() {
    const mark = markRef.current;
    if (!mark) return;
    if (prefersReducedMotion()) return;
    if (typeof mark.animate !== "function") return;
    const styles = getComputedStyle(mark);
    const duration = Number.parseFloat(
      styles.getPropertyValue("--store-dur-enter"),
    );
    const easing = styles.getPropertyValue("--store-ease-spring").trim();
    // Sem token legivel nao ha numero inventado: o pino apenas aparece.
    if (!Number.isFinite(duration) || duration <= 0 || !easing) return;
    mark.animate(
      [
        { transform: "translate(-50%, calc(-100% - 12px)) scaleY(1.06)" },
        { transform: "translate(-50%, -100%) scaleY(1)" },
      ],
      { duration, easing },
    );
  }

  // Sem token OU com a imagem quebrada, o quadro do mapa nao monta — e tudo
  // que depende dele (ajuste, credito, pino) segue o mesmo interruptor.
  const showMap = Boolean(source) && !mapFailed;

  /*
   * No `onLoad` o `<svg>` ainda nao montou. Este efeito anima a entrada ja
   * com a ref preenchida, inclusive apos uma nova tentativa ou novo centro.
   */
  useEffect(() => {
    if (mapLoaded) dropMark();
    // `dropMark` le os tokens na hora e nao guarda estado proprio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapLoaded]);

  function clamp(x: number, y: number) {
    const box = imageRef.current?.getBoundingClientRect();
    const maxX = (box?.width ?? MAP_WIDTH) * PAN_LIMIT;
    const maxY = (box?.height ?? MAP_HEIGHT) * PAN_LIMIT;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }

  function commit() {
    if (!mapLoaded || mapFailed) return;
    const width = imageRef.current?.getBoundingClientRect().width ?? MAP_WIDTH;
    onPin(panToCoordinate(center, offset.x, offset.y, width, zoom));
    setOffset({ x: 0, y: 0 });
    setAdjusting(false);
  }

  return (
    <div
      ref={pinRef}
      className="shop-pin shop-step-in"
      role="group"
      aria-label={t.address.pinTitle}
      tabIndex={-1}
    >
      {/* O titulo do passo subiu para o titulo do BLOCO (B-05): repetir a
          mesma frase aqui dentro era a tela com duas vozes. */}
      {showMap ? (
        <>
          <div className={`shop-map ${adjusting ? "shop-map--adjust" : ""}`}>
            <img
              key={imageAttempt}
              ref={imageRef}
              className="shop-map__img"
              src={source ?? undefined}
              alt=""
              width={MAP_WIDTH}
              height={MAP_HEIGHT}
              draggable={false}
              decoding="async"
              // Tokens restritos precisam do Referer. Envie apenas a origem,
              // sem revelar caminho, query ou a pagina de checkout ao provedor.
              referrerPolicy="strict-origin"
              onLoad={(event) => {
                if (event.currentTarget !== imageRef.current) return;
                setMapLoaded(true);
                // Um load repetido pode re-tocar a queda; a primeira entrada
                // ainda sem SVG e animada pelo efeito de `mapLoaded`.
                dropMark();
              }}
              // Imagem quebrada = quadro NENHUM: esconder a falha e mostrar o
              // fallback textual e melhor que icone rasgado + pino no vazio.
              onError={(event) => {
                if (event.currentTarget !== imageRef.current) return;
                if (pinRef.current?.contains(document.activeElement)) {
                  pinRef.current.focus({ preventScroll: true });
                }
                setMapLoaded(false);
                setMapFailed(true);
                setAdjusting(false);
                setOffset({ x: 0, y: 0 });
                drag.current = null;
              }}
              style={{
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
              }}
            />

            {/* O pino fica CRAVADO no centro do quadro e o mapa e que anda: e
                assim que o ponto entregue e exatamente o que o cliente viu.
                E um elemento NOSSO sobre a imagem (nunca o marker da URL
                estatica) — e por isso ele pode cair quando o mapa chega, e por
                isso so RENDERIZA depois de a imagem carregar. */}
            {mapLoaded ? (
              <svg
                ref={markRef}
                className="shop-map__pin"
                viewBox="0 0 24 32"
                width="26"
                height="34"
                aria-hidden="true"
              >
                <path
                  d="M12 1c6 0 11 4.7 11 10.6C23 20 12 31 12 31S1 20 1 11.6C1 5.7 6 1 12 1z"
                  fill="var(--ros-brand-action)"
                  stroke="var(--ros-on-brand)"
                  strokeWidth="1.5"
                />
                <circle cx="12" cy="11.5" r="3.6" fill="var(--ros-on-brand)" />
              </svg>
            ) : null}

            {adjusting ? (
              <div
                className="shop-map__grab"
                role="group"
                aria-label={t.address.pinMoveLabel}
                aria-describedby="pin-instructions pin-value"
                tabIndex={0}
                onPointerDown={(event) => {
                  drag.current = {
                    pointerId: event.pointerId,
                    x: event.clientX - offset.x,
                    y: event.clientY - offset.y,
                  };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  const start = drag.current;
                  if (!start || start.pointerId !== event.pointerId) return;
                  setOffset(
                    clamp(event.clientX - start.x, event.clientY - start.y),
                  );
                }}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
                onKeyDown={(event) => {
                  // Teclado move o mapa tanto quanto o dedo: quem nao arrasta
                  // com precisao continua conseguindo marcar a entrada.
                  const step: Record<string, [number, number]> = {
                    ArrowUp: [0, KEY_STEP],
                    ArrowDown: [0, -KEY_STEP],
                    ArrowLeft: [KEY_STEP, 0],
                    ArrowRight: [-KEY_STEP, 0],
                  };
                  const move = step[event.key];
                  if (!move) return;
                  event.preventDefault();
                  setOffset((current) =>
                    clamp(current.x + move[0], current.y + move[1]),
                  );
                }}
              />
            ) : null}
            {label && !adjusting ? <small className="shop-map__km">{label}<span>{ADDRESS_COPY.mapFrom}</span></small> : null}
            {/* "Ajustar ponto" dentro do mapa: o controle fica onde o ponto esta. */}
            {mapLoaded && !adjusting ? <button type="button" className="shop-map__adjust" onClick={() => setAdjusting(true)}>{t.address.pinAdjust}</button> : null}
          </div>

          <p className="shop-map__credit">{t.address.pinCredit}</p>
        </>
      ) : (
        <MapAbsent />
      )}

      {source && mapFailed ? (
        <button
          type="button"
          className="shop-btn shop-btn--ghost shop-mt-3"
          onClick={() => {
            pinRef.current?.focus({ preventScroll: true });
            setMapLoaded(false);
            setMapFailed(false);
            setImageAttempt((current) => current + 1);
          }}
        >
          {t.address.mapRetry}
        </button>
      ) : null}
      {showMap && !mapLoaded ? (
        <p className="shop-field__hint" role="status">
          {t.address.mapLoading}
        </p>
      ) : null}

      {/* Sem mapa NAO existe ajuste — e mandar "ajuste o ponto" sem botao de
          ajuste manda o cliente procurar um controle que nao esta na tela. */}
      {!showMap || !mapLoaded ? null : adjusting ? (
        <>
          <p className="shop-field__hint" id="pin-instructions">
            {t.address.pinDrag}
          </p>
          <output className="shop-field__hint" id="pin-value">
            {t.address.pinValue(
              panToCoordinate(
                center,
                offset.x,
                offset.y,
                imageRef.current?.getBoundingClientRect().width ?? MAP_WIDTH,
                zoom,
              ).latitude.toFixed(6),
              panToCoordinate(
                center,
                offset.x,
                offset.y,
                imageRef.current?.getBoundingClientRect().width ?? MAP_WIDTH,
                zoom,
              ).longitude.toFixed(6),
            )}
          </output>
          <div className="shop-pin__actions">
            <button
              type="button"
              className="shop-btn shop-btn--primary"
              onClick={commit}
            >
              {t.address.pinSave}
            </button>
            <button
              type="button"
              className="shop-btn shop-btn--ghost"
              onClick={() => setOffset({ x: 0, y: 0 })}
            >
              {t.address.pinReset}
            </button>
            <button
              type="button"
              className="shop-btn shop-btn--ghost"
              onClick={() => {
                setOffset({ x: 0, y: 0 });
                setAdjusting(false);
              }}
            >
              {t.address.pinCancel}
            </button>
          </div>
        </>
      ) : (
        // Ponto preciso nao pede frase: o mapa ja mostra. So o aproximado avisa.
        preciseEnough ? null : <p className="shop-field__hint">{t.address.pinApproximate}</p>
      )}
    </div>
  );
}
