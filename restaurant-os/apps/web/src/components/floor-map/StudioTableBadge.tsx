import studioMaterialTokens from './studio-materials/table-badge.json';
import { useTranslation } from 'react-i18next';
import { studioT } from '../../i18n/studio-copy';
import { useId, type CSSProperties } from 'react';
import { Check, ChefHat, Clock3, CreditCard, LockKeyhole, Sparkles, Users } from 'lucide-react';
import type { RestaurantTable } from '../../lib/api';
import type { SalonTableTelemetry } from './SalonLiveScene';
import type { SalonViewMode } from './salon-view-model';
import './studio-table-badge.css';

const ICONS = { AVAILABLE: Check, OCCUPIED: Users, WAITING_SERVICE: Clock3, ORDER_IN_PROGRESS: ChefHat, WAITING_PAYMENT: CreditCard, DIRTY: Sparkles, BLOCKED: LockKeyhole };
const STATE_ICONS = { free: Check, occupied: Users, waiting: Clock3, producing: ChefHat, ready: Check, payment: CreditCard, cleaning: Sparkles, blocked: LockKeyhole, attention: Clock3 };
type Props = {
  table?: RestaurantTable; label: string; selected: boolean; editing: boolean; status?: { name: string; color: string };
  movement?: 'arrival' | 'exit' | 'transfer'; onSelect: () => void; onOpen?: () => void;
  telemetry?: SalonTableTelemetry; viewMode?: SalonViewMode; dimmed?: boolean; eligible?: boolean; picking?: boolean; pulsing?: boolean; tone?: string;
};

/** Compact identity stays legible; only the pointed/selected table opens its card. */
export function StudioTableBadge({ table, label, selected, editing, status, movement, onSelect, onOpen, telemetry, viewMode, dimmed, eligible, picking, pulsing, tone }: Props) {
  useTranslation();
  const detailId = useId(), Icon = telemetry ? STATE_ICONS[telemetry.stateKey] ?? Users : table ? ICONS[table.status as keyof typeof ICONS] ?? Users : Users;
  const current = table?.sessions?.find(session => session.id === table.currentSessionId);
  const count = telemetry?.partySize ?? current?.partySize;
  const people = Number.isFinite(count) && Number(count) > 0 ? studioT('operation.people', { count: Number(count) }) : null;
  const movementText = movement === 'arrival' ? studioT('operation.arriving') : movement === 'exit' ? studioT('operation.leaving') : movement === 'transfer' ? studioT('operation.transferring') : null;
  const state = telemetry?.statusLabel ?? (!table ? studioT('operation.unlinked') : status?.name ?? studioT('operation.table'));
  const name = telemetry?.name ?? (table ? studioT('operation.tableName', { code: table.code }) : label);
  return <div className={['studio-table-marker', selected && 'is-selected', editing && 'is-editing', movement && 'is-moving', dimmed && 'is-dimmed', eligible && 'is-eligible', pulsing && 'is-pulsing', viewMode === 'heatmap' && 'is-heatmap', telemetry && `state-${telemetry.stateKey}`, telemetry && `risk-${telemetry.riskLevel}`].filter(Boolean).join(' ')} style={{ '--table-tone': tone ?? status?.color ?? studioMaterialTokens.unknownState } as CSSProperties}>
    <button type="button" className="studio-table-badge" data-floor-table-id={table?.id} aria-label={telemetry ? studioT('operation.tableDescription', { name, state, capacity: telemetry.capacity, detail: telemetry.detailLabel ? `, ${telemetry.detailLabel}` : '' }) : table ? studioT('operation.selectTable', { code: table.code }) : studioT('operation.selectObject', { name: label })} aria-describedby={detailId} aria-pressed={selected} aria-disabled={picking && !eligible ? true : undefined}
      onPointerDown={event => event.stopPropagation()}
      onClick={event => { event.stopPropagation(); onSelect(); }}
      onDoubleClick={event => { event.stopPropagation(); if (!editing && !picking) onOpen?.(); }}
      onKeyDown={event => { if (!editing && !picking && onOpen && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); event.stopPropagation(); onOpen(); } }}>
      <span className="studio-table-number">{table?.code ?? label.replace(/^Mesa\s*/i, '')}</span>
      {!editing && <span className="studio-table-state-icon"><Icon size={12} strokeWidth={2.5} /></span>}
    </button>
    <div className="studio-table-popover" id={detailId} role="tooltip">
      <strong>{name}</strong><span className="studio-table-state-text"><Icon size={12} />{state}</span>
      {!editing && people && <small>{people}</small>}
      {!editing && telemetry?.detailLabel && <small className="studio-table-operation-detail">{telemetry.detailLabel}</small>}
      {!editing && telemetry?.showCustomer && telemetry.customerName && <small>{telemetry.customerName}</small>}
      {!editing && viewMode === 'xray' && telemetry?.riskLevel !== 'calm' && telemetry && <small className="studio-table-operation-detail">{studioT('operation.risk', { score: telemetry.riskScore, prediction: telemetry.predictionLabel ?? studioT('operation.attention') })}</small>}
      {!editing && telemetry?.reserved && <small>{studioT('operation.reservation')}</small>}
    </div>
    {!editing && movementText && <span className="studio-table-movement" role="status">{movementText}</span>}
    <span className="studio-table-anchor" aria-hidden="true" />
  </div>;
}
