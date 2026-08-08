import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ShopError, type Coordinate, type Quote } from '../api';
import type { QuoteAsk, QuoteMemory } from '../state/quote-session';
import { money, t } from '../strings';

/**
 * Rascunho do endereco.
 *
 * Vive no App e sobrevive ao envio do pedido: quem pede duas vezes na mesma
 * noite nao redigita o CEP. O que NAO sobrevive e a cotacao — taxa e distancia
 * sao congeladas por token e precisam ser refeitas.
 */
export type AddressForm = {
  postalCode: string;
  number: string;
  complement: string;
  reference: string;
  pin: Coordinate | null;
  gps: (Coordinate & { accuracyMeters: number }) | null;
};

export const EMPTY_ADDRESS_FORM: AddressForm = {
  postalCode: '',
  number: '',
  complement: '',
  reference: '',
  pin: null,
  gps: null,
};

/** Mascara so de exibicao; o servidor recebe os 8 digitos limpos. */
function maskPostalCode(raw: string) {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  return digits.length > 5
    ? `${digits.slice(0, 5)}-${digits.slice(5)}`
    : digits;
}

function payloadOf(form: AddressForm): QuoteAsk {
  return {
    postalCode: form.postalCode,
    number: form.number.trim(),
    complement: form.complement.trim() || undefined,
    reference: form.reference.trim() || undefined,
    pin: form.pin ?? undefined,
    gps: form.gps ?? undefined,
  };
}

/** Identidade do que foi cotado: se muda, o token na mao nao vale mais. */
function keyOf(form: AddressForm) {
  return JSON.stringify(payloadOf(form));
}

export function AddressStep({
  slug,
  currency,
  initial,
  memory,
  onConfirm,
  onPickup,
  onBack,
}: {
  slug: string;
  currency: string;
  initial: AddressForm | null;
  /**
   * A memoria de cotacao da SESSAO — vem de fora porque esta tela e montada e
   * desmontada varias vezes no mesmo pedido (ir ao checkout, voltar em "Editar
   * endereco"). Se ela nascesse aqui, o token da cotacao ja paga morreria em
   * cada ida ao checkout, e a volta ao MESMO endereco viraria uma consulta nova
   * — ou um 503, se a loja estivesse com o teto cheio. Ver `createQuoteMemory`.
   */
  memory: QuoteMemory;
  onConfirm: (form: AddressForm, quote: Quote) => void;
  onPickup: () => void;
  onBack: () => void;
}) {
  const [form, setForm] = useState<AddressForm>(initial ?? EMPTY_ADDRESS_FORM);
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
  } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);

  // Uma cotacao pode chegar depois de outra mais nova ter saido. Sem este
  // contador a resposta velha sobrescreveria a taxa que o cliente esta vendo.
  const attempt = useRef(0);
  const formRef = useRef(form);
  useEffect(() => {
    formRef.current = form;
  }, [form]);

  const patch = useCallback((fields: Partial<AddressForm>) => {
    setForm((current) => ({ ...current, ...fields }));
  }, []);

  const runQuote = useCallback(
    async (current: AddressForm): Promise<Quote | null> => {
      const mine = ++attempt.current;
      const key = keyOf(current);
      setLoading(true);
      try {
        const result = await memory.quote(
          (request) => api.quote(slug, request),
          payloadOf(current),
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
          if (caught.status === 400 && !current.number.trim()) {
            setError({ title: t.address.needNumber });
          } else if (caught.status === 404) {
            setError({
              title: t.address.postalCodeUnknown,
              hint: t.address.postalCodeUnknownHint,
            });
          } else if (caught.status === 429) {
            setError({
              title: t.address.quoteTooMany,
              hint: t.address.quoteTooManyHint,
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
              title: caught.message || t.address.quotaExhausted,
              hint: t.address.quotaExhaustedHint,
              pickup: true,
            });
          } else if (caught.status === 0) {
            setError({ title: t.errors.network, hint: t.errors.networkHint });
          } else {
            // A mensagem do servidor e escrita para o cliente final quando
            // existe; o texto generico so cobre o que ela nao cobre.
            setError({
              title: caught.message || t.address.quoteFailed,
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
    [slug, memory],
  );

  // Dispara sozinho no que MUDA o resultado: CEP, numero, pino e GPS.
  // Complemento e referencia nao mexem em taxa nem em coordenada — cotar a cada
  // tecla deles gastaria o teto de consultas da loja por nada. Eles entram na
  // cotacao final, disparada na confirmacao.
  const autoKey = JSON.stringify([
    form.postalCode,
    form.number.trim(),
    form.pin,
    form.gps,
  ]);

  useEffect(() => {
    if (form.postalCode.length !== 8) return;
    const timer = setTimeout(() => {
      void runQuote(formRef.current);
    }, 420);
    return () => clearTimeout(timer);
    // `autoKey` resume as dependencias que importam; `form` inteiro re-cotaria
    // a cada tecla do complemento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoKey, runQuote]);

  function requestLocation() {
    if (!('geolocation' in navigator)) {
      setLocationNote(t.address.locationFailed);
      return;
    }
    setLocating(true);
    setLocationNote(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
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

  const inSync = quote !== null && quotedKey === keyOf(form);
  const withinRange = quote?.delivery.withinRange ?? false;
  const complete = form.postalCode.length === 8 && form.number.trim().length > 0;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (loading || !complete) return;

    // A confirmacao SEMPRE termina com um token que corresponde ao que esta na
    // tela. Complemento e referencia digitados depois da ultima cotacao entram
    // aqui — sao eles que o entregador le na porta.
    const fresh = inSync ? quote : await runQuote(form);
    if (!fresh || !fresh.delivery.withinRange) return;
    onConfirm(form, fresh);
  }

  const resolved = quote?.address;
  const distanceKm =
    quote && quote.delivery.distanceMeters > 0
      ? (quote.delivery.distanceMeters / 1000).toFixed(1).replace('.', ',')
      : null;

  return (
    <form className="shop-wrap" onSubmit={handleSubmit} noValidate>
      <div style={{ paddingTop: '1.25rem' }}>
        <h2 className="shop-section__title">{t.address.title}</h2>

        <label className="shop-field">
          <span className="shop-field__label">{t.address.postalCodeLabel}</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            enterKeyHint="next"
            value={maskPostalCode(form.postalCode)}
            onChange={(event) =>
              patch({
                postalCode: event.target.value.replace(/\D/g, '').slice(0, 8),
              })
            }
            placeholder={t.address.postalCodePlaceholder}
          />
          <p className="shop-field__hint">
            {loading && !resolved ? t.address.looking : t.address.postalCodeHint}
          </p>
        </label>

        {/* Rua, bairro e cidade sao do SERVIDOR: e o texto que vai para o
            ticket. Mostrar em campo editavel faria o cliente corrigir uma coisa
            que o entregador nunca veria. */}
        {resolved ? (
          <p className="shop-resolved" role="status">
            {resolved.street ? `${resolved.street}, ` : ''}
            {resolved.district}
            <span className="shop-resolved__city">
              {resolved.city} · {resolved.state}
            </span>
          </p>
        ) : null}

        <label className="shop-field">
          <span className="shop-field__label">{t.address.numberLabel}</span>
          <input
            type="text"
            inputMode="numeric"
            enterKeyHint="next"
            value={form.number}
            onChange={(event) =>
              patch({ number: event.target.value.slice(0, 12) })
            }
            placeholder={t.address.numberPlaceholder}
          />
        </label>

        <label className="shop-field">
          <span className="shop-field__label">
            {t.address.complementLabel}{' '}
            <span className="shop-field__optional">
              {t.address.complementOptional}
            </span>
          </span>
          <input
            type="text"
            value={form.complement}
            maxLength={60}
            onChange={(event) => patch({ complement: event.target.value })}
            placeholder={t.address.complementPlaceholder}
          />
        </label>

        <label className="shop-field">
          <span className="shop-field__label">
            {t.address.referenceLabel}{' '}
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
        </label>

        <button
          type="button"
          className="shop-btn shop-btn--ghost"
          style={{ marginTop: '1rem' }}
          onClick={requestLocation}
          disabled={locating}
        >
          {locating ? t.address.locating : t.address.useLocation}
        </button>

        {locationNote ? (
          <p className="shop-note" role="status">
            {locationNote}
          </p>
        ) : null}

        {/* O passo que evita o erro mais caro da operacao: entregar na porta
            errada. So aparece quando ha coordenada — sem ela, o mapa mentiria. */}
        {quote?.coordinate ? (
          <PinConfirm
            center={quote.coordinate}
            preciseEnough={quote.precision.preciseEnough}
            onPin={(coordinate) => patch({ pin: coordinate })}
          />
        ) : null}

        {quote && withinRange ? (
          <div className="shop-quote">
            <div className="shop-quote__row">
              <span>{t.address.feeLabel}</span>
              <strong>{money(quote.delivery.feeCents, currency)}</strong>
            </div>
            <p className="shop-quote__meta">
              {quote.delivery.etaMinutes
                ? t.address.etaLabel(quote.delivery.etaMinutes)
                : null}
              {quote.delivery.etaMinutes && distanceKm ? ' · ' : null}
              {distanceKm ? t.address.distanceLabel(distanceKm) : null}
            </p>
          </div>
        ) : null}

        {quote && !withinRange ? (
          <div className="shop-note" role="status">
            <strong>{t.address.outOfRange}</strong> {t.address.outOfRangeHint}
            <button
              type="button"
              className="shop-btn shop-btn--ghost"
              style={{ marginTop: '0.75rem' }}
              onClick={onPickup}
            >
              {t.address.switchToPickup}
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="shop-error" role="alert">
            <strong>{error.title}</strong>
            {error.hint ? <> {error.hint}</> : null}
            {error.pickup ? (
              // O teto de consultas e da LOJA. Sem esta saida, o cliente que
              // ja escolheu a comida perderia o pedido por um limite que nao e
              // dele — que e exatamente o que a frente existe para evitar.
              <div>
                <button
                  type="button"
                  className="shop-btn shop-btn--ghost"
                  style={{ marginTop: '0.75rem' }}
                  onClick={onPickup}
                >
                  {t.address.switchToPickup}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          className="shop-btn shop-btn--ghost"
          style={{ marginTop: '1rem' }}
          onClick={onBack}
        >
          {t.address.back}
        </button>
      </div>

      <div className="shop-bar">
        <div className="shop-bar__inner">
          {/* Bloqueio EXPLICADO, no mesmo padrao do pedido minimo: o slot do CTA
              vira a frase que diz o que falta. */}
          {!complete ? (
            <p className="shop-btn shop-btn--blocked" role="status">
              {t.address.needPostalCode}
            </p>
          ) : quote && !withinRange ? (
            <p className="shop-btn shop-btn--blocked" role="status">
              {t.address.outOfRange}
            </p>
          ) : (
            <button
              type="submit"
              className="shop-btn shop-btn--primary"
              disabled={loading}
            >
              {loading ? t.address.confirming : t.address.confirm}
              {quote && inSync && withinRange ? (
                <>
                  <span className="shop-btn__spacer" />
                  {money(quote.delivery.feeCents, currency)}
                </>
              ) : null}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

/* ── Confirmacao do pino ────────────────────────────────────────────────── */

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN as
  | string
  | undefined;

/** Largura logica pedida a API estatica. A conversao de pixel depende dela. */
const MAP_WIDTH = 640;
const MAP_HEIGHT = 360;
const MAP_ZOOM = 16;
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
) {
  // Quanto o navegador esticou a imagem: 1 px de tela nao e 1 px do mapa.
  const scale = renderedWidth / MAP_WIDTH || 1;
  const world = 256 * 2 ** MAP_ZOOM;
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
  onPin,
}: {
  center: Coordinate;
  preciseEnough: boolean;
  onPin: (coordinate: Coordinate) => void;
}) {
  const [adjusting, setAdjusting] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const imageRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  // O estilo escuro so e pedido uma vez: trocar de tema no meio de um pedido e
  // raro, e um listener aqui custaria um render a cada mudanca de sistema.
  const dark = useMemo(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches,
    [],
  );

  const source = MAPBOX_TOKEN
    ? `https://api.mapbox.com/styles/v1/mapbox/${dark ? 'dark-v11' : 'streets-v12'}/static/${center.longitude.toFixed(6)},${center.latitude.toFixed(6)},${MAP_ZOOM},0/${MAP_WIDTH}x${MAP_HEIGHT}@2x?access_token=${encodeURIComponent(MAPBOX_TOKEN)}`
    : null;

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
    const width = imageRef.current?.getBoundingClientRect().width ?? MAP_WIDTH;
    onPin(panToCoordinate(center, offset.x, offset.y, width));
    setOffset({ x: 0, y: 0 });
    setAdjusting(false);
  }

  return (
    <div className="shop-pin">
      <span className="shop-field__label">{t.address.pinTitle}</span>

      {source ? (
        <>
          <div className={`shop-map ${adjusting ? 'shop-map--adjust' : ''}`}>
            <img
              ref={imageRef}
              className="shop-map__img"
              src={source}
              alt=""
              width={MAP_WIDTH}
              height={MAP_HEIGHT}
              draggable={false}
              decoding="async"
              style={{
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
              }}
            />

            {/* O pino fica CRAVADO no centro do quadro e o mapa e que anda: e
                assim que o ponto entregue e exatamente o que o cliente viu. */}
            <svg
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

            {adjusting ? (
              <div
                className="shop-map__grab"
                role="application"
                aria-label={t.address.pinMoveLabel}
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
          </div>

          <p className="shop-map__credit">{t.address.pinCredit}</p>
        </>
      ) : (
        // Sem token o mapa some e a tela CONTINUA: o endereco em texto com o
        // pedido de conferencia resolve o pedido do mesmo jeito.
        <p className="shop-field__hint">{t.address.mapUnavailable}</p>
      )}

      {/* Sem mapa NAO existe ajuste — e mandar "ajuste o ponto" sem botao de
          ajuste manda o cliente procurar um controle que nao esta na tela. */}
      {!source ? null : adjusting ? (
        <>
          <p className="shop-field__hint">{t.address.pinDrag}</p>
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
        <>
          <p className="shop-field__hint">
            {preciseEnough ? t.address.pinHint : t.address.pinApproximate}
          </p>
          <button
            type="button"
            className="shop-btn shop-btn--ghost"
            style={{ marginTop: '0.75rem' }}
            onClick={() => setAdjusting(true)}
          >
            {t.address.pinAdjust}
          </button>
        </>
      )}
    </div>
  );
}
