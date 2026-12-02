import { operatorErrorMessage } from "../../lib/operator-error";
import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  MapPin,
  Loader2,
  Check,
  Plus,
  Trash2,
  CircleDollarSign,
} from "lucide-react";
import { api, type DeliveryZone } from "../../lib/api";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import {
  MAX_PUBLIC_ORDER_CENTS,
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";

/*
 * O mapa do ponto de saida chega por import(), so quando o passo do mapa abre
 * (28/11/2026): Configuracoes abria ja com o mapa e a simulacao de rota no
 * pacote da rota, colada no teto de bytes, sem ninguem ter pedido o mapa.
 */
const AddressMiniMap = retryableLazyComponent(() =>
  import("./AddressMiniMap").then((module) => ({ default: module.AddressMiniMap })),
);

type OriginPoint = { lat: number; lng: number };

function validOriginPoint(point: OriginPoint): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180 &&
    (point.lat !== 0 || point.lng !== 0)
  );
}

// A street name or postcode can contain digits. Only an explicit house-number
// component qualifies; never infer the door from "Rua 7 de Setembro" or a CEP.
function hasOriginNumber(address: string): boolean {
  return (
    /[,;]\s*\d{1,6}(?:[-/]?[a-z])?\s*(?=[,;]|$)/i.test(address) ||
    /(?:\bn(?:[\u00fau]mero|[º°.]|ro\.?)|#)[ ]*\d+[a-z]?\b/i.test(address) ||
    // O jeito natural, sem virgula: "Rua Francisco Furlan 111 Sorocaba".
    // Fica de fora o CEP ("18045-300": o hifen barra) e a data no nome da
    // rua ("Rua 25 de Marco"). Exigir a virgula travava o botao e so
    // passava marcando "sem numero" — que gravava o endereco ERRADO.
    /\s\d{1,6}(?:[-/]?[a-z])?(?!\s+de\b)(?=\s|[,;]|$)/i.test(address)
  );
}

function hasNoOriginNumber(address: string): boolean {
  return /\bs\s*\/\s*n\b|\bsem\s+n[\u00fau]mero\b/i.test(address);
}

/**
 * Uma etapa do ponto de saida (Configuracoes > Geral, aba "Ponto de saida"):
 * "Endereco" e "Ponto no mapa" sao as duas abas do painel, sobre a MESMA
 * instancia do componente — o endereco digitado e o pino conferido nao se
 * perdem ao trocar de aba. Sem `originStep`, nada muda: os filhos saem como
 * antes, sem involucro.
 */
function OriginStep({
  split,
  active,
  children,
}: {
  split: boolean;
  active: boolean;
  children: ReactNode;
}) {
  if (!split) return <>{children}</>;
  return (
    <div className="dloc-step" hidden={!active}>
      {children}
    </div>
  );
}

/** The geocoder only previews a point. A map gesture confirms the entrance
 * used for both departure and return; it never asserts rooftop/GPS accuracy.
 *
 * `part` (Configuracoes > Geral, campanha config-abas de 06/10/2026): a aba
 * nova mostra o ponto de saida e as faixas em dois paineis de UMA tarefa
 * cada. O componente e o mesmo, com as mesmas regras e as mesmas gravacoes;
 * `part` so escolhe qual metade aparece (sem ele, as duas, como antes).
 * `onDirtyChange` conta a quem hospeda que ha edicao ainda nao salva: o
 * resumo de gravacao da aba nao pode dizer "Tudo salvo" por cima dela. */
export function DeliveryLocationCard({
  token,
  canManage,
  part,
  onDirtyChange,
  originStep,
  onLocated,
}: {
  token: string;
  canManage: boolean;
  part?: "origin" | "zones";
  onDirtyChange?: (dirty: boolean) => void;
  /** Qual etapa do ponto de saida aparece (sem ela, as duas juntas). */
  originStep?: "address" | "map";
  /** O endereco virou um ponto no mapa: quem hospeda mostra o mapa. */
  onLocated?: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [address, setAddress] = useState("");
  const [withoutNumber, setWithoutNumber] = useState(false);
  const [point, setPoint] = useState<OriginPoint | null>(null);
  const [pointConfirmed, setPointConfirmed] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<unknown>(null);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState(false);
  const [mapSlow, setMapSlow] = useState(false);
  const attempt = useRef(0);
  const edited = useRef(false);
  const numberHintId = useId();
  const [ok, setOk] = useState(false);
  // O ponto gravado nesta visita: depois do "Salvo!" o formulario continua
  // com o endereco digitado (o rotulo do servidor pode vir normalizado), e
  // isso nao e edicao pendente.
  const [originSaved, setOriginSaved] = useState(false);
  const showOrigin = part !== "zones";
  const showZones = part !== "origin";

  const locationQuery = useQuery({
    queryKey: ["delivery", "location"],
    queryFn: () => api.deliveryLocation(token),
    enabled: Boolean(token),
  });
  const loc = locationQuery.data;

  useEffect(() => {
    if (!loc || edited.current) return;
    setAddress(loc.addressLabel ?? "");
    if (
      loc.lat != null &&
      loc.lng != null &&
      validOriginPoint({ lat: loc.lat, lng: loc.lng })
    ) {
      setPoint({ lat: loc.lat, lng: loc.lng });
    }
  }, [loc]);

  useEffect(
    () => () => {
      attempt.current += 1;
    },
    [],
  );
  useEffect(() => {
    if (!ok) return;
    const timer = setTimeout(() => setOk(false), 2500);
    return () => clearTimeout(timer);
  }, [ok]);

  const save = useMutation({
    mutationFn: (input: { address: string; point: OriginPoint }) =>
      api.deliverySetLocation(token, input.address, input.point),
    onSuccess: () => {
      setOk(true);
      setOriginSaved(true);
      void queryClient.invalidateQueries({ queryKey: ["delivery"] });
      void queryClient.invalidateQueries({ queryKey: ["delivery-location"] });
    },
  });

  const submittedAddress =
    withoutNumber && !hasNoOriginNumber(address)
      ? `${address.trim()}, S/N`
      : address.trim();
  const numbered = hasOriginNumber(address);
  const unnumbered = withoutNumber || hasNoOriginNumber(address);
  const numberComplete = numbered !== unnumbered;
  const canSave =
    canManage &&
    address.trim().length >= 4 &&
    numberComplete &&
    point !== null &&
    pointConfirmed &&
    !locating &&
    !save.isPending;

  /*
   * O mapa so existe enquanto a aba dele esta VISIVEL. Montado escondido ele
   * media 0x0 e a camera ficava no centro padrao (Sao Paulo) mesmo com o
   * endereco ja localizado. Sem token, ou se o mapa nao carregar em 10 s, o
   * ponto achado pelo endereco pode ser confirmado sem ele: a loja nunca
   * fica travada sem conseguir cadastrar o proprio endereco.
   */
  const mapVisible = !originStep || originStep === "map";
  const mapUnavailable = Boolean(loc?.mapboxToken) && mapSlow;
  const mapUsable = mapReady || (mapUnavailable && point !== null);
  useEffect(() => {
    setMapSlow(false);
    if (!mapVisible || mapReady || !loc?.mapboxToken) return;
    const timer = setTimeout(() => setMapSlow(true), 10000);
    return () => clearTimeout(timer);
  }, [mapVisible, mapReady, loc?.mapboxToken]);

  function useCurrentPosition() {
    if (!canManage || save.isPending) return;
    if (!navigator.geolocation) {
      setGeoError(true);
      return;
    }
    const mine = ++attempt.current;
    edited.current = true;
    setGeoBusy(true);
    setGeoError(false);
    setPointConfirmed(false);
    setOk(false);
    navigator.geolocation.getCurrentPosition(
      (found) => {
        if (mine !== attempt.current) return;
        setGeoBusy(false);
        const next = { lat: found.coords.latitude, lng: found.coords.longitude };
        if (!validOriginPoint(next)) {
          setGeoError(true);
          return;
        }
        setPoint(next);
        onLocated?.();
      },
      () => {
        if (mine !== attempt.current) return;
        setGeoBusy(false);
        setGeoError(true);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  }

  function invalidatePoint() {
    edited.current = true;
    attempt.current += 1;
    setPoint(null);
    setPointConfirmed(false);
    setLocating(false);
    setLocateError(null);
    setGeoBusy(false);
    setGeoError(false);
    setOk(false);
    setOriginSaved(false);
    save.reset();
  }

  async function previewOrigin() {
    if (!canManage || save.isPending || address.trim().length < 4) return;
    const mine = ++attempt.current;
    edited.current = true;
    setPointConfirmed(false);
    setLocating(true);
    setLocateError(null);
    setOk(false);
    try {
      const found = await api.deliveryQuote(token, submittedAddress);
      if (mine !== attempt.current) return;
      if (!validOriginPoint(found))
        throw new Error(t("delivery.location.notFound"));
      setPoint({ lat: found.lat, lng: found.lng });
      onLocated?.();
    } catch (error) {
      if (mine === attempt.current) setLocateError(error);
    } finally {
      if (mine === attempt.current) setLocating(false);
    }
  }

  function confirmPoint(next: OriginPoint) {
    if (
      !canManage ||
      !mapUsable ||
      save.isPending ||
      address.trim().length < 4 ||
      !validOriginPoint(next)
    )
      return;
    edited.current = true;
    attempt.current += 1;
    setLocating(false);
    setLocateError(null);
    setPoint(next);
    setPointConfirmed(true);
    setOk(false);
    setOriginSaved(false);
  }

  function saveOrigin() {
    if (!canSave || !point) return;
    save.mutate({ address: submittedAddress, point: { ...point } });
  }

  // ---- Zonas de entrega (raio + taxa) ----
  const configQuery = useQuery({
    queryKey: ["delivery", "config"],
    queryFn: () => api.deliveryConfig(token),
    enabled: Boolean(token),
  });
  const [zones, setZones] = useState<DeliveryZone[] | null>(null);
  const [maxKm, setMaxKm] = useState<number>(10);
  // A tabela que vale no servidor (lida ou acabada de gravar): o que difere
  // dela e edicao pendente.
  const [zonesBase, setZonesBase] = useState<{
    maxKm: number;
    zones: DeliveryZone[];
  } | null>(null);
  useEffect(() => {
    if (configQuery.data && zones === null) {
      setZones(configQuery.data.zones);
      setMaxKm(configQuery.data.maxKm);
      setZonesBase({
        maxKm: configQuery.data.maxKm,
        zones: configQuery.data.zones,
      });
    }
  }, [configQuery.data]); // eslint-disable-line react-hooks/exhaustive-deps

  /*
   * As faixas so podem ser SALVAS depois de terem sido LIDAS. Enquanto
   * `configQuery` nao resolve (ou rejeita), `zones` continua null e o corpo do
   * POST seria `{ maxKm: 10, zones: [] }` — o padrao do componente, nao o da
   * filial. Um clique nesse estado apagaria a tabela de taxas real sem que
   * ninguem tivesse editado uma linha.
   */
  const zonesLoaded = zones !== null;
  const [zoneOk, setZoneOk] = useState(false);
  const [invalidFeeIndexes, setInvalidFeeIndexes] = useState<Set<number>>(
    () => new Set(),
  );
  const saveZones = useMutation({
    mutationFn: () =>
      api.deliverySetConfig(token, { maxKm, zones: zones ?? [] }),
    onSuccess: (cfg) => {
      setZones(cfg.zones);
      setMaxKm(cfg.maxKm);
      setZonesBase({ maxKm: cfg.maxKm, zones: cfg.zones });
      setZoneOk(true);
      setTimeout(() => setZoneOk(false), 2500);
      queryClient.invalidateQueries({ queryKey: ["delivery"] });
    },
  });
  const updateZone = (i: number, patch: Partial<DeliveryZone>) =>
    setZones((z) =>
      (z ?? []).map((zone, idx) => (idx === i ? { ...zone, ...patch } : zone)),
    );
  const addZone = () =>
    setZones((z) => [
      ...(z ?? []),
      { maxKm: ((z ?? []).at(-1)?.maxKm ?? 0) + 3, feeCents: 1000 },
    ]);
  const removeZone = (i: number) => {
    setZones((z) => (z ?? []).filter((_, idx) => idx !== i));
    setInvalidFeeIndexes(new Set());
  };
  const setFeeValidity = (index: number, valid: boolean) =>
    setInvalidFeeIndexes((current) => {
      const next = new Set(current);
      if (valid) next.delete(index);
      else next.add(index);
      return next;
    });

  const originDirty =
    canManage &&
    !originSaved &&
    (address.trim() !== (loc?.addressLabel ?? "").trim() ||
      withoutNumber ||
      pointConfirmed);
  const zonesDirty =
    canManage &&
    zonesBase !== null &&
    (maxKm !== zonesBase.maxKm ||
      invalidFeeIndexes.size > 0 ||
      JSON.stringify(zones) !== JSON.stringify(zonesBase.zones));
  const dirty = (showOrigin && originDirty) || (showZones && zonesDirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  return (
    <section className={part ? "dloc-card dloc-card--part" : "dloc-card"}>
      {part ? null : (
        <div className="dloc-head">
          <span className="dloc-icon">
            <MapPin size={16} />
          </span>
          <div>
            <h3>{t("delivery.location.title")}</h3>
            <p>{t("delivery.location.subtitle")}</p>
          </div>
        </div>
      )}

      {showOrigin ? (
        <>
          {loc?.lat != null && loc?.lng != null ? (
            <div className="dloc-current">
              <Check size={14} />
              <span>
                {loc.addressLabel ??
                  `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`}
              </span>
            </div>
          ) : (
            <div className="dloc-current is-empty">
              {t("delivery.location.noOrigin")}
            </div>
          )}

          {canManage && (
            <>
              <OriginStep
                split={Boolean(originStep)}
                active={originStep === "address"}
              >
                <div className="dloc-form" style={{ flexWrap: "wrap" }}>
                  <input
                    value={address}
                    disabled={save.isPending}
                    style={{ minWidth: 0, minHeight: 44, flexBasis: "240px" }}
                    maxLength={500}
                    onChange={(e) => {
                      invalidatePoint();
                      setAddress(e.target.value);
                    }}
                    placeholder={t("delivery.location.addressPlaceholder")}
                    aria-label={t("delivery.location.addressAria")}
                    aria-describedby={numberHintId}
                    aria-invalid={address.trim().length >= 4 && !numberComplete}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void previewOrigin();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="dloc-save"
                    style={{ minHeight: 44 }}
                    disabled={
                      save.isPending || locating || address.trim().length < 4
                    }
                    onClick={() => void previewOrigin()}
                  >
                    {locating ? (
                      <Loader2 size={14} className="dloc-spin" />
                    ) : (
                      <MapPin size={14} />
                    )}
                    {locating
                      ? t("delivery.location.locating")
                      : t("delivery.location.preview")}
                  </button>
                </div>
                <label className="dloc-without-number">
                  <input
                    type="checkbox"
                    checked={withoutNumber}
                    disabled={save.isPending}
                    onChange={(event) => {
                      invalidatePoint();
                      setWithoutNumber(event.target.checked);
                    }}
                  />
                  {t("delivery.address.withoutNumber")}
                </label>
                <small id={numberHintId}>
                  {t("delivery.location.numberRequired")}
                </small>
                {locateError != null && (
                  <p className="dloc-err" role="alert">
                    {operatorErrorMessage(
                      locateError,
                      t,
                      t("delivery.location.notFound"),
                    )}
                  </p>
                )}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button
                    type="button"
                    className="dloc-zone-add"
                    style={{ minHeight: 44 }}
                    disabled={geoBusy || save.isPending}
                    onClick={useCurrentPosition}
                  >
                    {geoBusy ? (
                      <Loader2 size={14} className="dloc-spin" />
                    ) : (
                      <MapPin size={14} />
                    )}
                    {t("delivery.location.useMyLocation")}
                  </button>
                  {onLocated ? (
                    <button
                      type="button"
                      className="dloc-zone-add"
                      style={{ minHeight: 44 }}
                      disabled={save.isPending}
                      onClick={() => {
                        edited.current = true;
                        onLocated();
                      }}
                    >
                      {t("delivery.location.markOnMap")}
                    </button>
                  ) : null}
                </div>
                {geoError && (
                  <p className="dloc-err" role="alert">
                    {t("delivery.location.geoDenied")}
                  </p>
                )}
              </OriginStep>
              <OriginStep
                split={Boolean(originStep)}
                active={originStep === "map"}
              >
                <div inert={save.isPending} aria-busy={save.isPending}>
                  {mapVisible ? (
                    <Suspense fallback={null}>
                      <AddressMiniMap
                        token={loc?.mapboxToken ?? null}
                        origin={null}
                        point={point}
                        zones={[]}
                        maxKm={10}
                        outOfRange={false}
                        onPinMove={confirmPoint}
                        onReadyChange={setMapReady}
                      />
                    </Suspense>
                  ) : null}
                </div>
                <p role="status" className="dloc-note">
                  {t(
                    pointConfirmed
                      ? "delivery.location.pointConfirmed"
                      : "delivery.location.pointHint",
                  )}
                </p>
                {!mapReady && !mapUnavailable && (
                  <small>{t("delivery.location.mapRequired")}</small>
                )}
                {!mapReady && mapUnavailable && (
                  <small role="status">
                    {t("delivery.location.mapUnavailable")}
                  </small>
                )}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button
                    type="button"
                    className="dloc-zone-add"
                    style={{ minHeight: 44 }}
                    disabled={
                      !mapUsable ||
                      !point ||
                      !numberComplete ||
                      pointConfirmed ||
                      locating ||
                      save.isPending
                    }
                    onClick={() => {
                      if (mapUsable && point) confirmPoint(point);
                    }}
                  >
                    {/* Confirmado, o botao apagado parecia TRAVADO e o dono nao
                        via que faltava so o "Salvar". Ele passa a dizer o que
                        ja aconteceu e aponta o proximo passo. */}
                    {pointConfirmed ? (
                      <>
                        <Check size={14} />
                        {t("delivery.location.pointConfirmedButton")}
                      </>
                    ) : (
                      t("delivery.location.confirmPoint")
                    )}
                  </button>
                  <button
                    type="button"
                    className="dloc-save"
                    style={{ minHeight: 44 }}
                    disabled={!canSave}
                    onClick={saveOrigin}
                  >
                    {save.isPending ? (
                      <Loader2 size={14} className="dloc-spin" />
                    ) : (
                      <Check size={14} />
                    )}
                    {t(
                      save.isPending
                        ? "delivery.location.savingZones"
                        : ok
                          ? "delivery.location.saved"
                          : "delivery.location.confirmAndSave",
                    )}
                  </button>
                </div>
              </OriginStep>
            </>
          )}
          {/* O motivo REAL do servidor: "Endereco nao encontrado" so vale quando foi
          isso mesmo. Um 403 de permissao ou um 500 tambem caiam aqui e a tela
          mandava o operador reescrever um endereco que estava certo. */}
          {save.isError && (
            <p className="dloc-err" role="alert">
              {operatorErrorMessage(
                save.error,
                t,
                t("delivery.location.notFound"),
              )}
            </p>
          )}
        </>
      ) : null}

      {/* Zonas de entrega: raio + taxa por distancia */}
      {showZones ? (
        <div className="dloc-zones">
          <div className="dloc-zones-head">
            <span className="dloc-zones-title">
              <CircleDollarSign size={14} /> {t("delivery.location.zonesTitle")}
            </span>
            <label className="dloc-maxkm">
              {t("delivery.location.maxRadius")}
              <input
                type="number"
                min={1}
                step={0.5}
                value={maxKm}
                disabled={!canManage}
                onChange={(e) => setMaxKm(Number(e.target.value))}
              />{" "}
              km
            </label>
          </div>
          <div className="dloc-zone-list">
            {(zones ?? []).map((z, i) => (
              <div key={i} className="dloc-zone">
                <span>{t("delivery.location.zoneUpTo")}</span>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={z.maxKm}
                  disabled={!canManage}
                  aria-label={t("delivery.location.zoneMaxAria", {
                    index: i + 1,
                  })}
                  onChange={(e) =>
                    updateZone(i, { maxKm: Number(e.target.value) })
                  }
                />
                <span>km</span>
                <span className="dloc-zone-arrow">→</span>
                <ZoneFeeInput
                  index={i}
                  feeCents={z.feeCents}
                  disabled={!canManage}
                  onChange={(feeCents) => updateZone(i, { feeCents })}
                  onValidityChange={setFeeValidity}
                />
                {canManage && (
                  <button
                    type="button"
                    className="dloc-zone-x"
                    aria-label={t("delivery.location.zoneRemoveAria", {
                      index: i + 1,
                    })}
                    onClick={() => removeZone(i)}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
          {configQuery.isError && (
            <p className="dloc-err" role="alert">
              {t("delivery.location.zonesLoadError")}{" "}
              <button
                type="button"
                className="dloc-zone-add"
                onClick={() => void configQuery.refetch()}
              >
                {t("common.retry")}
              </button>
            </p>
          )}
          {canManage && (
            <div className="dloc-zone-actions">
              <button
                className="dloc-zone-add"
                onClick={addZone}
                disabled={!zonesLoaded}
              >
                <Plus size={13} /> {t("delivery.location.addZone")}
              </button>
              <button
                className="dloc-save"
                disabled={
                  saveZones.isPending ||
                  !zonesLoaded ||
                  invalidFeeIndexes.size > 0
                }
                onClick={() => saveZones.mutate()}
              >
                {saveZones.isPending ? (
                  <Loader2 size={13} className="dloc-spin" />
                ) : zoneOk ? (
                  <Check size={13} />
                ) : (
                  <CircleDollarSign size={13} />
                )}
                {saveZones.isPending
                  ? t("delivery.location.savingZones")
                  : zoneOk
                    ? t("delivery.location.saved")
                    : t("delivery.location.saveZones")}
              </button>
            </div>
          )}
          {/* Configuracao de dinheiro que falha em silencio faz a filial cobrar as
            faixas antigas enquanto a tela mostra as editadas. O motivo real do
            servidor entra aqui; o botao volta a "Salvar zonas", nunca a
            "Salvo!". */}
          {saveZones.isError && (
            <p className="dloc-err" role="alert">
              {operatorErrorMessage(
                saveZones.error,
                t,
                t("delivery.location.zonesSaveError"),
              )}
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function ZoneFeeInput({
  index,
  feeCents,
  disabled,
  onChange,
  onValidityChange,
}: {
  index: number;
  feeCents: number;
  disabled: boolean;
  onChange: (feeCents: number) => void;
  onValidityChange: (index: number, valid: boolean) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => formatCurrency(feeCents));
  const parsed = parseMoneyInput(draft, {
    minCents: 0,
    maxCents: MAX_PUBLIC_ORDER_CENTS,
  });

  return (
    <div className="dloc-zone-fee">
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        disabled={disabled}
        aria-invalid={!parsed.ok}
        aria-label={t("delivery.location.zoneFeeAria", { index: index + 1 })}
        onChange={(event) => {
          const next = event.target.value.slice(0, 128);
          setDraft(next);
          const result = parseMoneyInput(next, {
            minCents: 0,
            maxCents: MAX_PUBLIC_ORDER_CENTS,
          });
          onValidityChange(index, result.ok);
          if (result.ok) onChange(result.cents);
        }}
      />
      {!parsed.ok && (
        <small role="alert">{t(moneyInputErrorKey(parsed.code))}</small>
      )}
    </div>
  );
}
