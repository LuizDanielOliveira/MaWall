import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Check,
  Crosshair,
  Loader2,
  MapPin,
  Search,
  Target,
} from "lucide-react";
import {
  api,
  type AddressCandidate,
  type DeliveryLocation,
} from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";
import { AddressMiniMap } from "./AddressMiniMap";

/**
 * ESCOLHER O ENDERECO — busca a esquerda, mapa a direita.
 *
 * O QUE ESTAVA ERRADO ANTES. Era um `<input>` e um botao "Cotar". O operador
 * digitava o endereco como se fala ("Rua das Flores 100"), o servidor
 * geocodificava sem saber onde fica a loja, e o resultado — uma rua homonima em
 * outro estado — voltava como "fora do raio de entrega". O pedido morria ali, e
 * a tela nao dava nenhuma pista do que fazer a seguir.
 *
 * O QUE MUDA. O operador digita e VE as opcoes, cada uma com distancia e taxa
 * ja calculadas, ordenadas por perto. Escolhe uma, o pino cai no mapa, e ele
 * confere com os olhos. Se o mapa errou a porta, arrasta o pino. Se o endereco
 * esta fora do raio, a tela diz de quanto e oferece liberar com um motivo, em
 * vez de travar.
 *
 * A escolha nunca e implicita: enquanto ninguem selecionar um candidato, nao ha
 * ponto confirmado. A tela prefere nao ter endereco a ter o endereco errado —
 * porque um pedido sem endereco o operador percebe, e um pedido no endereco
 * errado so aparece quando o entregador liga de outro bairro.
 */

export type ChosenAddress = {
  label: string;
  lat: number;
  lng: number;
  distanceKm: number | null;
  feeCents: number | null;
  outOfRange: boolean;
  /** Legacy provider ranking; choosing a pin does not measure physical accuracy. */
  precisionMeters: number;
  /** `true` quando um humano moveu o pino: nada supera isso. */
  pinned: boolean;
  confirmed?: boolean;
  approximate?: boolean;
  quoteStatus?: "pending" | "ready" | "error";
  addressComplete?: boolean;
};

const DEBOUNCE_MS = 320;
const MIN_QUERY = 3;
/** Acima disto a coordenada nao localiza uma casa — no maximo um quarteirao. */
const IMPRECISE_ABOVE_METERS = 120;

export function AddressPicker({
  token,
  seed,
  value,
  onChange,
  onLocationLoaded,
}: {
  token: string;
  /**
   * Ultimo endereco do CLIENTE SALVO (06/11/2026): vira o texto da busca, e o
   * operador confirma pelo caminho de sempre — candidato, numero e taxa. Nunca
   * vira endereco confirmado sozinho: a taxa e o raio podem ter mudado.
   */
  seed?: { key: number; query: string } | null;
  value: ChosenAddress | null;
  onChange: (next: ChosenAddress | null) => void;
  onLocationLoaded?: (location: DeliveryLocation) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [touched, setTouched] = useState(false);
  const [chosenStreet, setChosenStreet] = useState<AddressCandidate | null>(null);
  const [houseNumber, setHouseNumber] = useState("");
  const [withoutNumber, setWithoutNumber] = useState(false);
  const selectionEpoch = useRef(0);
  const choiceRef = useRef(value);
  choiceRef.current = value;
  useEffect(() => () => { selectionEpoch.current += 1; }, []);
  const seedKey = seed?.key;
  const seedQuery = seed?.query;
  useEffect(() => {
    if (seedKey === undefined || !seedQuery) return;
    setQuery(seedQuery);
    setTouched(true);
  }, [seedKey, seedQuery]);
  function publish(next: ChosenAddress | null) {
    choiceRef.current = next;
    onChange(next);
  }

  const locationQuery = useQuery({
    queryKey: ["delivery-location"],
    queryFn: () => api.deliveryLocation(token),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
  });
  const location = locationQuery.data ?? null;

  useEffect(() => {
    if (location && onLocationLoaded) onLocationLoaded(location);
  }, [location, onLocationLoaded]);

  // Debounce: cada tecla e uma chamada paga de geocoder. 320 ms e o intervalo
  // em que uma pessoa termina de escrever uma palavra.
  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebounced(query.trim()),
      DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [query]);

  const searchQuery = useQuery({
    queryKey: ["delivery-address-search", debounced],
    queryFn: () => api.deliveryAddressSearch(token, debounced),
    enabled: Boolean(token) && debounced.length >= MIN_QUERY,
    staleTime: 5 * 60_000,
  });

  const origin =
    location?.lat != null && location?.lng != null
      ? { lat: location.lat, lng: location.lng }
      : null;
  const zones = location?.deliveryConfig?.zones ?? [];
  const maxKm = location?.deliveryConfig?.maxKm ?? 10;

  const candidates = query.trim() === debounced ? (searchQuery.data?.candidates ?? []) : [];
  const searching = searchQuery.isFetching && debounced.length >= MIN_QUERY;
  const emptyResult =
    !searching &&
    debounced.length >= MIN_QUERY &&
    searchQuery.isSuccess &&
    candidates.length === 0;

  function choose(candidate: AddressCandidate) {
    selectionEpoch.current += 1;
    setTouched(true);
    setChosenStreet(candidate);
    setHouseNumber(candidate.houseNumber ?? "");
    setWithoutNumber(candidate.houseNumber === "S/N");
    const approximate = candidate.kind !== "address" || candidate.numberMatched === false ||
      ["interpolated", "approximate"].includes(candidate.accuracy ?? "") || candidate.precisionMeters > IMPRECISE_ABOVE_METERS;
    void quoteChosen({
      label: candidate.fullLabel,
      lat: candidate.lat,
      lng: candidate.lng,
      distanceKm: null,
      feeCents: null,
      outOfRange: candidate.outOfRange,
      precisionMeters: candidate.precisionMeters,
      pinned: false,
      approximate,
      confirmed: !approximate,
      addressComplete: Boolean(candidate.houseNumber?.trim()),
    });
  }

  /**
   * Pino movido: reprecifica no servidor, porque a taxa e dele. Recalcular a
   * distancia aqui no navegador daria um numero que o pedido nao usa — e o
   * cliente ouviria uma taxa no telefone e veria outra na comanda.
   */
  function movePin(next: { lat: number; lng: number }) {
    setTouched(true);
    const label =
      chosenStreet && houseNumber.trim() ? labelWithNumber(chosenStreet, houseNumber.trim()) :
        value?.label ?? (query.trim() || t("delivery.address.pinLabel"));
    const optimistic: ChosenAddress = {
      label,
      lat: next.lat,
      lng: next.lng,
      distanceKm: null,
      feeCents: null,
      outOfRange: false,
      precisionMeters: value?.precisionMeters ?? chosenStreet?.precisionMeters ?? 0,
      pinned: true,
      approximate: false,
      confirmed: true,
      addressComplete: value?.addressComplete ?? Boolean(chosenStreet && houseNumber.trim()),
    };
    return quoteChosen(optimistic);
  }

  async function quoteChosen(chosen: ChosenAddress) {
    const mine = ++selectionEpoch.current;
    publish({ ...chosen, feeCents: null, distanceKm: null, quoteStatus: "pending" });
    try {
      const quote = await api.deliveryQuotePoint(token, chosen.label, { lat: chosen.lat, lng: chosen.lng });
      if (mine !== selectionEpoch.current) return;
      if (typeof quote.distanceKm !== "number" || !Number.isFinite(quote.distanceKm) || quote.distanceKm < 0 || typeof quote.feeCents !== "number" || !Number.isInteger(quote.feeCents) || quote.feeCents < 0 || typeof quote.outOfRange !== "boolean") throw new Error("Invalid delivery quotation");
      publish({
        ...chosen,
        confirmed: choiceRef.current?.confirmed ?? chosen.confirmed,
        distanceKm: quote.distanceKm,
        feeCents: quote.feeCents,
        outOfRange: quote.outOfRange,
        quoteStatus: "ready",
      });
    } catch {
      if (mine !== selectionEpoch.current) return;
      // A cotacao falhou, o ponto continua valido. O rodape mostra a taxa como
      // desconhecida em vez de mostrar a taxa do ponto anterior, que seria uma
      // mentira silenciosa sobre quanto o cliente vai pagar.
      publish({ ...chosen, confirmed: choiceRef.current?.confirmed ?? chosen.confirmed, distanceKm: null, feeCents: null, quoteStatus: "error" });
    }
  }

  const imprecise =
    value != null &&
    !value.pinned &&
    (value.approximate || value.precisionMeters > IMPRECISE_ABOVE_METERS);

  return (
    <div className="addr-picker">
      <div className="addr-side">
        <div className="addr-search">
          {searching ? (
            <Loader2 size={14} className="ndl-spin" />
          ) : (
            <Search size={14} />
          )}
          <input
            value={query}
            onChange={(event) => {
              selectionEpoch.current += 1;
              setQuery(event.target.value);
              setChosenStreet(null);
              // Digitar de novo invalida a escolha anterior: manter o ponto
              // velho enquanto o texto muda e como o endereco errado entra sem
              // ninguem notar.
              if (value) publish(null);
            }}
            placeholder={t("delivery.address.searchPlaceholder")}
            aria-label={t("delivery.address.searchAria")}
            autoComplete="off"
          />
        </div>

        {chosenStreet && (
          <div>
          <label className="addr-number">
            <span>{t("delivery.address.houseNumber")}</span>
            <input
              type="text" inputMode="text" maxLength={20} value={houseNumber} disabled={withoutNumber}
              onChange={(event) => {
                selectionEpoch.current += 1;
                setHouseNumber(event.target.value);
                publish(null);
              }}
              onBlur={() => {
                if (houseNumber.trim() === (chosenStreet.houseNumber ?? "")) return;
                setQuery(labelWithNumber(chosenStreet, houseNumber.trim()));
              }}
            />
            <small>{t("delivery.address.houseNumberHint")}</small>
          </label>
          <label className="addr-confirm">
            <input type="checkbox" checked={withoutNumber} onChange={(event) => {
              setWithoutNumber(event.target.checked);
              setHouseNumber(event.target.checked ? "S/N" : "");
              selectionEpoch.current += 1;
              if (!event.target.checked) { publish(null); return; }
              void quoteChosen({
                label: labelWithNumber(chosenStreet, "S/N"),
                lat: value?.lat ?? chosenStreet.lat, lng: value?.lng ?? chosenStreet.lng,
                distanceKm: null, feeCents: null, outOfRange: false,
                precisionMeters: chosenStreet.precisionMeters, pinned: false,
                approximate: true, confirmed: false, addressComplete: true,
              });
            }} />
            {t("delivery.address.withoutNumber")}
          </label>
          </div>
        )}

        {location && origin === null && (
          <p className="addr-warn" role="status">
            <AlertTriangle size={13} />
            {t("delivery.address.noOrigin")}
          </p>
        )}

        <div className="addr-results">
          {query.trim().length > 0 && query.trim().length < MIN_QUERY && (
            <p className="addr-hint">{t("delivery.address.keepTyping")}</p>
          )}

          {emptyResult && (
            <p className="addr-hint is-empty">
              {t("delivery.address.noResults")}
            </p>
          )}

          {candidates.map((candidate) => {
            const selected =
              value != null &&
              !value.pinned &&
              value.lat === candidate.lat &&
              value.lng === candidate.lng;
            return (
              <button
                key={candidate.id}
                type="button"
                className={`addr-option${selected ? " is-selected" : ""}${candidate.outOfRange ? " is-out" : ""}`}
                onClick={() => choose(candidate)}
                aria-pressed={selected}
              >
                <span className="addr-option-icon">
                  {selected ? <Check size={14} /> : <MapPin size={14} />}
                </span>
                <span className="addr-option-body">
                  <strong>{candidate.label}</strong>
                  <small>{contextLine(candidate)}</small>
                </span>
                <span className="addr-option-meta">
                  {candidate.distanceKm != null && (
                    <b>
                      {t("delivery.address.km", {
                        value: candidate.distanceKm,
                      })}
                    </b>
                  )}
                  <em
                    title={
                      candidate.feeEstimated && candidate.feeCents != null
                        ? t("delivery.address.feeEstimatedHint")
                        : undefined
                    }
                  >
                    {candidate.outOfRange
                      ? t("delivery.address.outBadge")
                      : candidate.feeCents != null
                        ? candidate.feeEstimated
                          ? t("delivery.address.feeEstimated", {
                              fee: formatCurrency(candidate.feeCents),
                            })
                          : formatCurrency(candidate.feeCents)
                        : "—"}
                  </em>
                </span>
                {selected && (
                  <span className="ros-sr-only">
                    {t("delivery.address.selectedSr")}
                  </span>
                )}
              </button>
            );
          })}

          {!searching &&
            candidates.length === 0 &&
            !emptyResult &&
            !touched && (
              <p className="addr-hint">
                <Target size={12} /> {t("delivery.address.startHint")}
              </p>
            )}
        </div>

        {value && (
          <div
            className={`addr-chosen${value.outOfRange ? " is-out" : ""}`}
            role="status"
          >
            <Crosshair size={14} />
            <div className="addr-chosen-body">
              <strong>{value.label}</strong>
              {value.addressComplete === false && <small className="addr-imprecise">{t("delivery.address.numberRequired")}</small>}
              <span>
                {value.quoteStatus === "pending" ? t("delivery.address.quotePending") : value.quoteStatus === "error" ? t("delivery.address.quoteFailed") : value.distanceKm != null
                  ? t("delivery.address.chosenDistance", {
                      km: value.distanceKm,
                      fee:
                        value.feeCents != null
                          ? formatCurrency(value.feeCents)
                          : "—",
                    })
                  : t("delivery.address.chosenNoDistance")}
                {value.pinned ? ` · ${t("delivery.address.pinned")}` : ""}
              </span>
              {imprecise && (
                <>
                  <small className="addr-imprecise">
                    <AlertTriangle size={11} />
                    {t("delivery.address.imprecise")}
                  </small>
                  <label className="addr-confirm">
                    <input type="checkbox" checked={value.confirmed === true} disabled={value.addressComplete === false} onChange={(event) => publish({ ...value, confirmed: event.target.checked })} />
                    {t("delivery.address.confirmApproximate")}
                  </label>
                </>
              )}
              {value.quoteStatus === "error" && <button type="button" className="addr-quote-retry" onClick={() => void quoteChosen(value)}>{t("delivery.address.quoteRetry")}</button>}
            </div>
          </div>
        )}
      </div>

      <AddressMiniMap
        token={location?.mapboxToken ?? null}
        origin={origin}
        point={value ? { lat: value.lat, lng: value.lng } : null}
        zones={zones}
        maxKm={maxKm}
        outOfRange={Boolean(value?.outOfRange)}
        onPinMove={(next) => void movePin(next)}
      />
    </div>
  );
}
function labelWithNumber(candidate: AddressCandidate, number: string) {
  return [`${candidate.street ?? candidate.label}, ${number}`, candidate.district, candidate.city, candidate.state, candidate.postalCode].filter(Boolean).join(", ");
}
function contextLine(candidate: AddressCandidate) {
  return (
    [candidate.district, candidate.city, candidate.state]
      .filter(Boolean)
      .join(" · ") || candidate.fullLabel
  );
}
