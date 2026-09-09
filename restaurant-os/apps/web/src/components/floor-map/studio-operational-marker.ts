import studioMaterialTokens from './studio-materials/operational-marker.json';
import type { SalonSceneObjectSignal, SalonTableTelemetry } from './SalonLiveScene';
import type { SalonViewMode } from './salon-view-model';

/** Three materials accept concrete colors, never the DOM telemetry's CSS vars. */
const STATE_HEX: Record<SalonTableTelemetry['stateKey'], string> = {
  free: studioMaterialTokens.stateHexFree, occupied: studioMaterialTokens.stateHexOccupied, waiting: studioMaterialTokens.stateHexWaiting, producing: studioMaterialTokens.stateHexProducing,
  ready: studioMaterialTokens.stateHexReady, payment: studioMaterialTokens.stateHexPayment, cleaning: studioMaterialTokens.stateHexCleaning, blocked: studioMaterialTokens.stateHexBlocked, attention: studioMaterialTokens.stateHexAttention,
};

export function studioOperationalTone(info: SalonTableTelemetry | undefined, mode: SalonViewMode | undefined, fallback = studioMaterialTokens.studioOperationalTone): string {
  if (!info) return fallback;
  if (mode === 'xray' && info.riskLevel !== 'calm') return info.riskLevel === 'attention' ? studioMaterialTokens.studioOperationalTone2 : studioMaterialTokens.stateHexAttention;
  if (mode === 'heatmap') {
    const heat = Number.isFinite(info.heat) ? Math.min(1, Math.max(0, info.heat)) : 0;
    const from = heat < .5 ? [83, 202, 154] : [233, 174, 70];
    const to = heat < .5 ? [233, 174, 70] : [243, 106, 103];
    const mix = heat < .5 ? heat * 2 : (heat - .5) * 2;
    return '#' + from.map((channel, index) => Math.round(channel + (to[index] - channel) * mix).toString(16).padStart(2, '0')).join('');
  }
  return STATE_HEX[info.stateKey] ?? fallback;
}

type StationKind = 'bar' | 'kitchen' | 'cashier' | 'entrance';
export function studioOperationalStationSignal(id: string, kind: string, byObject?: ReadonlyMap<string, SalonSceneObjectSignal>, byStation?: Readonly<Partial<Record<StationKind, SalonSceneObjectSignal>>>): SalonSceneObjectSignal | undefined {
  const station = kind === 'door' ? 'entrance' : kind;
  if (!['bar', 'kitchen', 'cashier', 'entrance'].includes(station)) return undefined;
  // Imported stations preserve their classic ID. Added 3D stations show the same
  // aggregate for that area; no invented attribution to an individual appliance.
  return byObject?.get(id) ?? byStation?.[station as StationKind];
}
