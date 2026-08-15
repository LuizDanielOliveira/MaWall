import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MapPin, Loader2, Check, Plus, Trash2, CircleDollarSign } from "lucide-react";
import { api, type DeliveryZone } from "../../lib/api";
import {
  MAX_PUBLIC_ORDER_CENTS,
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";

/**
 * Configuracoes → Localizacao da entrega. O operador digita o endereco REAL da
 * filial; geocodificamos de verdade (Nominatim) e gravamos como origem das rotas.
 * O mapa de Rotas & Entregas passa a abrir/centralizar automaticamente aqui para
 * qualquer um logado nesta conta.
 */
export function DeliveryLocationCard({ token, canManage }: { token: string; canManage: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [address, setAddress] = useState("");
  const [ok, setOk] = useState(false);

  const locationQuery = useQuery({
    queryKey: ["delivery", "location"],
    queryFn: () => api.deliveryLocation(token),
    enabled: Boolean(token),
  });
  const loc = locationQuery.data;

  useEffect(() => {
    if (loc?.addressLabel && !address) setAddress(loc.addressLabel);
  }, [loc?.addressLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () => api.deliverySetLocation(token, address),
    onSuccess: () => {
      setOk(true);
      setTimeout(() => setOk(false), 2500);
      queryClient.invalidateQueries({ queryKey: ["delivery"] });
    },
  });

  // ---- Zonas de entrega (raio + taxa) ----
  const configQuery = useQuery({
    queryKey: ["delivery", "config"],
    queryFn: () => api.deliveryConfig(token),
    enabled: Boolean(token),
  });
  const [zones, setZones] = useState<DeliveryZone[] | null>(null);
  const [maxKm, setMaxKm] = useState<number>(10);
  useEffect(() => {
    if (configQuery.data && zones === null) {
      setZones(configQuery.data.zones);
      setMaxKm(configQuery.data.maxKm);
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
    mutationFn: () => api.deliverySetConfig(token, { maxKm, zones: zones ?? [] }),
    onSuccess: (cfg) => {
      setZones(cfg.zones);
      setMaxKm(cfg.maxKm);
      setZoneOk(true);
      setTimeout(() => setZoneOk(false), 2500);
      queryClient.invalidateQueries({ queryKey: ["delivery"] });
    },
  });
  const updateZone = (i: number, patch: Partial<DeliveryZone>) =>
    setZones((z) => (z ?? []).map((zone, idx) => (idx === i ? { ...zone, ...patch } : zone)));
  const addZone = () =>
    setZones((z) => [...(z ?? []), { maxKm: ((z ?? []).at(-1)?.maxKm ?? 0) + 3, feeCents: 1000 }]);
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

  return (
    <section className="dloc-card">
      <div className="dloc-head">
        <span className="dloc-icon"><MapPin size={16} /></span>
        <div>
          <h3>{t("delivery.location.title")}</h3>
          <p>{t("delivery.location.subtitle")}</p>
        </div>
      </div>

      {loc?.lat != null && loc?.lng != null ? (
        <div className="dloc-current">
          <Check size={14} />
          <span>{loc.addressLabel ?? `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`}</span>
        </div>
      ) : (
        <div className="dloc-current is-empty">{t("delivery.location.noOrigin")}</div>
      )}

      {canManage && (
        <div className="dloc-form">
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={t("delivery.location.addressPlaceholder")}
            aria-label={t("delivery.location.addressAria")}
            onKeyDown={(e) => { if (e.key === "Enter" && address.trim().length >= 4) save.mutate(); }}
          />
          <button
            className="dloc-save"
            disabled={save.isPending || address.trim().length < 4}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 size={14} className="dloc-spin" /> : ok ? <Check size={14} /> : <MapPin size={14} />}
            {save.isPending ? t("delivery.location.locating") : ok ? t("delivery.location.saved") : t("delivery.location.locateAndSave")}
          </button>
        </div>
      )}
      {/* O motivo REAL do servidor: "Endereco nao encontrado" so vale quando foi
          isso mesmo. Um 403 de permissao ou um 500 tambem caiam aqui e a tela
          mandava o operador reescrever um endereco que estava certo. */}
      {save.isError && (
        <p className="dloc-err" role="alert">
          {save.error instanceof Error && save.error.message
            ? save.error.message
            : t("delivery.location.notFound")}
        </p>
      )}

      {/* Zonas de entrega: raio + taxa por distancia */}
      <div className="dloc-zones">
        <div className="dloc-zones-head">
          <span className="dloc-zones-title"><CircleDollarSign size={14} /> {t("delivery.location.zonesTitle")}</span>
          <label className="dloc-maxkm">
            {t("delivery.location.maxRadius")}
            <input type="number" min={1} step={0.5} value={maxKm} disabled={!canManage} onChange={(e) => setMaxKm(Number(e.target.value))} /> km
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
                aria-label={t("delivery.location.zoneMaxAria", { index: i + 1 })}
                onChange={(e) => updateZone(i, { maxKm: Number(e.target.value) })}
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
                  aria-label={t("delivery.location.zoneRemoveAria", { index: i + 1 })}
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
            <button className="dloc-zone-add" onClick={addZone} disabled={!zonesLoaded}><Plus size={13} /> {t("delivery.location.addZone")}</button>
            <button className="dloc-save" disabled={saveZones.isPending || !zonesLoaded || invalidFeeIndexes.size > 0} onClick={() => saveZones.mutate()}>
              {saveZones.isPending ? <Loader2 size={13} className="dloc-spin" /> : zoneOk ? <Check size={13} /> : <CircleDollarSign size={13} />}
              {saveZones.isPending ? t("delivery.location.savingZones") : zoneOk ? t("delivery.location.saved") : t("delivery.location.saveZones")}
            </button>
          </div>
        )}
        {/* Configuracao de dinheiro que falha em silencio faz a filial cobrar as
            faixas antigas enquanto a tela mostra as editadas. O motivo real do
            servidor entra aqui; o botao volta a "Salvar zonas", nunca a
            "Salvo!". */}
        {saveZones.isError && (
          <p className="dloc-err" role="alert">
            {saveZones.error instanceof Error && saveZones.error.message
              ? saveZones.error.message
              : t("delivery.location.zonesSaveError")}
          </p>
        )}
      </div>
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
