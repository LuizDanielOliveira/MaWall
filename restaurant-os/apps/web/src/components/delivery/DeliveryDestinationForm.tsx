import "./substrate.css";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type AddressCandidate, type DeliveryDto } from "../../lib/api";
import { operatorErrorMessage, serverErrorCode } from "../../lib/operator-error";
import { emberPointerDown } from "../../ui/press-ember";
import { AddressMiniMap } from "./AddressMiniMap";
import { correctDestination, destinationGestureKey } from "./incident-api";

/**
 * A CORRECAO DO DESTINO (Entregas V3 4.6, V3-INC02) — o formulario que o
 * painel da ocorrencia pede por `import()` so quando a loja toca "Corrigir o
 * endereco". O texto vem na parte `deliveryIncident` (a mesma do painel).
 *
 * O QUE ELE MANDA: o endereco, o bairro e o PONTO que a loja confirmou, a
 * ocorrencia que a correcao resolve, a versao da ENTREGA em `If-Match` e a
 * chave do gesto (guardada ate a resposta; a mesma no retry de rede).
 *
 * DE ONDE VEM O PONTO — tres portas, nenhuma implicita:
 *  - a BUSCA de endereco, para quem pode buscar (`delivery.create`: a rota de
 *    busca gasta geocodificador e a exige no servidor);
 *  - o PINO do mapa, quando a filial tem mapa (sem token o mapa e croqui e
 *    nao arrasta);
 *  - o campo do ponto, escrito ou colado ("-23.55, -46.63"): o cliente que
 *    manda a localizacao pelo telefone e a saida quando nao ha busca nem mapa.
 *
 * O QUE ELE NAO FAZ: cotar frete. A correcao nao muda frete nem repasse
 * (§2.5) — mostrar uma taxa nova seria prometer o que o servidor nao grava.
 * A geometria nova e do replanejamento (inc. 5): quando o ponto anda mais de
 * 50 m, a tela avisa que a corrida vai pedir revisao.
 */

const DEBOUNCE_MS = 320;
const MIN_QUERY = 3;
/** O mesmo limiar do servidor (`ADDRESS_CHANGED_METERS`, run-progress). */
const MOVED_METERS = 50;

export type DestinationDelivery = Pick<
  DeliveryDto,
  "id" | "version" | "addressLine" | "neighborhood" | "lat" | "lng"
>;

type Point = { lat: number; lng: number };

/** "-23.55, -46.63" -> ponto; qualquer outra coisa -> nulo. */
function parsePoint(raw: string): Point | null {
  const match = raw
    .trim()
    .match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/u);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

const pointText = (point: Point) => `${point.lat}, ${point.lng}`;

/** Distancia em metros (haversine), so para o aviso — quem decide e o servidor. */
function metersBetween(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

export default function DeliveryDestinationForm({
  token,
  delivery,
  incidentId,
  canSearch,
  onDone,
  onCancel,
  onStale,
}: {
  token: string;
  delivery: DestinationDelivery;
  incidentId: string;
  /** `delivery.create`: a busca de endereco (a rota a exige). */
  canSearch: boolean;
  onDone: () => void;
  onCancel: () => void;
  /** A entrega mudou (412): a Central rele o instantaneo. */
  onStale: () => void;
}) {
  const { t } = useTranslation();
  const [address, setAddress] = useState(delivery.addressLine);
  const [neighborhood, setNeighborhood] = useState(delivery.neighborhood ?? "");
  const [pointRaw, setPointRaw] = useState(
    pointText({ lat: delivery.lat, lng: delivery.lng }),
  );
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gestureKey = useRef<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // O mapa: o token publico e a loja (`GET /delivery/location`, delivery.view).
  const location = useQuery({
    queryKey: ["delivery-location"],
    queryFn: () => api.deliveryLocation(token),
    staleTime: 5 * 60_000,
  }).data;
  const search = useQuery({
    queryKey: ["delivery-address-search", debounced],
    queryFn: ({ signal }) => api.deliveryAddressSearch(token, debounced, { signal }),
    enabled: canSearch && debounced.length >= MIN_QUERY,
    staleTime: 5 * 60_000,
  });
  const candidates =
    query.trim() === debounced ? (search.data?.candidates ?? []) : [];

  const original = { lat: delivery.lat, lng: delivery.lng };
  const point = parsePoint(pointRaw);
  const trimmed = address.trim();
  const changed =
    point !== null &&
    (trimmed !== delivery.addressLine ||
      neighborhood.trim() !== (delivery.neighborhood ?? "") ||
      point.lat !== original.lat ||
      point.lng !== original.lng);
  const ready = !sending && trimmed.length >= 4 && changed;
  const moved = point !== null && metersBetween(original, point) > MOVED_METERS;

  const choose = (candidate: AddressCandidate) => {
    setAddress(candidate.label);
    setNeighborhood(candidate.district ?? "");
    setPointRaw(pointText({ lat: candidate.lat, lng: candidate.lng }));
    setQuery("");
  };

  const submit = async () => {
    if (!ready || point === null) return;
    setSending(true);
    setError(null);
    gestureKey.current ??= destinationGestureKey(delivery.id);
    try {
      await correctDestination(
        token,
        delivery.id,
        {
          address: trimmed,
          ...(neighborhood.trim() ? { neighborhood: neighborhood.trim() } : {}),
          lat: point.lat,
          lng: point.lng,
          incidentId,
        },
        delivery.version,
        gestureKey.current,
      );
      gestureKey.current = null;
      onDone();
    } catch (failure) {
      const code = serverErrorCode(failure);
      // Recusa nomeada fecha o gesto; rede/timeout mantem a chave.
      if (code) gestureKey.current = null;
      if (code === "DELIVERY_VERSION_MISMATCH") onStale();
      setError(
        code === "DELIVERY_VERSION_MISMATCH"
          ? t("deliveryIncident.destination.stale")
          : operatorErrorMessage(failure, t, t("deliveryIncident.destination.failed")),
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="rd-destination" aria-label={t("deliveryIncident.destination.title")}>
      <h4>{t("deliveryIncident.destination.title")}</h4>
      <p className="rd-destination-current">
        {t("deliveryIncident.destination.current", {
          address: delivery.neighborhood
            ? `${delivery.addressLine} · ${delivery.neighborhood}`
            : delivery.addressLine,
          // `lng` e reservado no i18next (troca o idioma): nomes proprios.
          latitude: delivery.lat,
          longitude: delivery.lng,
        })}
      </p>
      {canSearch && (
        <label className="rd-incident-field">
          <span>{t("deliveryIncident.destination.search")}</span>
          <input
            name="search"
            value={query}
            disabled={sending}
            autoComplete="off"
            placeholder={t("deliveryIncident.destination.searchPlaceholder")}
            onChange={(event) => setQuery(event.target.value)}
          />
          {search.isFetching && debounced.length >= MIN_QUERY && (
            <small>{t("deliveryIncident.destination.searching")}</small>
          )}
        </label>
      )}
      {candidates.length > 0 && (
        <ul className="rd-destination-candidates">
          {candidates.map((candidate) => (
            <li key={candidate.id}>
              <button
                type="button"
                className="rd-destination-candidate"
                onPointerDown={emberPointerDown}
                onClick={() => choose(candidate)}
              >
                {candidate.fullLabel}
              </button>
            </li>
          ))}
        </ul>
      )}
      {canSearch &&
        search.isSuccess &&
        !search.isFetching &&
        debounced.length >= MIN_QUERY &&
        candidates.length === 0 &&
        query.trim() === debounced && (
          <small className="rd-incident-hint">
            {t("deliveryIncident.destination.noResults")}
          </small>
        )}
      <label className="rd-incident-field">
        <span>{t("deliveryIncident.destination.address")}</span>
        <input
          name="address"
          value={address}
          maxLength={300}
          disabled={sending}
          onChange={(event) => setAddress(event.target.value)}
        />
      </label>
      <label className="rd-incident-field">
        <span>{t("deliveryIncident.destination.neighborhood")}</span>
        <input
          name="neighborhood"
          value={neighborhood}
          maxLength={120}
          disabled={sending}
          onChange={(event) => setNeighborhood(event.target.value)}
        />
      </label>
      <div className="rd-destination-map">
        <AddressMiniMap
          token={location?.mapboxToken ?? null}
          origin={
            location?.lat != null && location?.lng != null
              ? { lat: location.lat, lng: location.lng }
              : null
          }
          point={point ?? original}
          zones={location?.deliveryConfig?.zones ?? []}
          maxKm={location?.deliveryConfig?.maxKm ?? 10}
          outOfRange={false}
          onPinMove={(next) => setPointRaw(pointText(next))}
        />
      </div>
      <label className="rd-incident-field">
        <span>{t("deliveryIncident.destination.point")}</span>
        <input
          name="point"
          value={pointRaw}
          inputMode="decimal"
          disabled={sending}
          aria-invalid={point === null ? true : undefined}
          onChange={(event) => setPointRaw(event.target.value)}
        />
        <small>
          {point === null
            ? t("deliveryIncident.destination.pointInvalid")
            : t("deliveryIncident.destination.pointHint")}
        </small>
      </label>
      {moved && (
        <p className="rd-destination-moved rd-incident-hint">
          {t("deliveryIncident.destination.moved")}
        </p>
      )}
      <p className="rd-incident-hint">
        {t("deliveryIncident.destination.money")}{" "}
        {t("deliveryIncident.destination.portal")}
      </p>
      {error && (
        <p className="rd-destination-error rd-incident-status" data-tone="danger" role="status">
          {error}
        </p>
      )}
      <div className="rd-incident-buttons">
        <button
          type="button"
          className="rd-btn rd-btn-primary"
          disabled={!ready}
          onPointerDown={emberPointerDown}
          onClick={() => void submit()}
        >
          {sending
            ? t("deliveryIncident.destination.sending")
            : t("deliveryIncident.destination.confirm")}
        </button>
        <button
          type="button"
          className="rd-btn"
          disabled={sending}
          onPointerDown={emberPointerDown}
          onClick={onCancel}
        >
          {t("deliveryIncident.destination.cancel")}
        </button>
      </div>
    </section>
  );
}
