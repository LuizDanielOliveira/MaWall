import {
  Armchair,
  Layers3,
  Sparkles,
  SquareMousePointer,
  Users,
} from 'lucide-react';
import { useMemo, type CSSProperties } from 'react';
import type { RestaurantTable, TableStatus } from '../../lib/api';

type FloorMapCanvasProps = {
  tables: RestaurantTable[];
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => void | Promise<void>;
};

type VisualTable = {
  table: RestaurantTable;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  shape: string;
  hasRealObject: boolean;
};

const statusLabel: Record<TableStatus, string> = {
  AVAILABLE: 'Disponível',
  OCCUPIED: 'Ocupada',
  WAITING_SERVICE: 'Chamando',
  ORDER_IN_PROGRESS: 'Em preparo',
  WAITING_PAYMENT: 'Pagamento',
  DIRTY: 'Suja',
  BLOCKED: 'Bloqueada',
};

const statusHint: Record<TableStatus, string> = {
  AVAILABLE: 'Livre para abrir atendimento.',
  OCCUPIED: 'Mesa em atendimento.',
  WAITING_SERVICE: 'Cliente precisa de atendimento.',
  ORDER_IN_PROGRESS: 'Há pedido em preparo.',
  WAITING_PAYMENT: 'Conta solicitada.',
  DIRTY: 'Mesa precisa ser limpa.',
  BLOCKED: 'Mesa indisponível.',
};

export function FloorMapCanvas({
  tables,
  selectedTableId,
  onSelectTable,
  onChangeStatus,
}: FloorMapCanvasProps) {
  const visualTables = useMemo(() => {
    return tables
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
      .map((table, index) => buildVisualTable(table, index));
  }, [tables]);

  const selectedTable = useMemo(() => {
    return tables.find((table) => table.id === selectedTableId) ?? null;
  }, [tables, selectedTableId]);

  const stageSize = useMemo(() => {
    const maxX = Math.max(
      ...visualTables.map((item) => item.x + item.width),
      880,
    );

    const maxY = Math.max(
      ...visualTables.map((item) => item.y + item.height),
      560,
    );

    return {
      width: Math.ceil(maxX + 120),
      height: Math.ceil(maxY + 120),
    };
  }, [visualTables]);

  const areaCount = new Set(
    tables.map((table) => table.floorArea?.name).filter(Boolean),
  ).size;

  return (
    <div className="floor-map-shell">
      <div className="floor-map-toolbar">
        <div>
          <strong>Salão visual</strong>
          <span>
            {tables.length} mesas · {areaCount || 1} área
            {areaCount === 1 ? '' : 's'} · realtime ativo
          </span>
        </div>

        <div className="floor-map-toolbar-badges">
          <span>
            <Layers3 size={14} />
            Camada operacional
          </span>
          <span>
            <Sparkles size={14} />
            Base premium
          </span>
        </div>
      </div>

      <div className="floor-map-layout">
        <div className="floor-map-viewport">
          <div
            className="floor-map-stage"
            style={
              {
                '--stage-width': `${stageSize.width}px`,
                '--stage-height': `${stageSize.height}px`,
              } as CSSProperties
            }
          >
            <div className="floor-map-grid" />
            <div className="floor-map-wall floor-map-wall-top" />
            <div className="floor-map-wall floor-map-wall-left" />
            <div className="floor-map-zone-label">Matriz · salão principal</div>

            {visualTables.map((item) => (
              <button
                key={item.table.id}
                className={[
                  'floor-table-node',
                  statusClass(item.table.status),
                  selectedTableId === item.table.id ? 'is-selected' : '',
                  item.hasRealObject ? 'has-real-position' : 'is-fallback',
                ].join(' ')}
                style={
                  {
                    '--x': `${item.x}px`,
                    '--y': `${item.y}px`,
                    '--w': `${item.width}px`,
                    '--h': `${item.height}px`,
                    '--r': `${item.rotation}deg`,
                    '--z': item.zIndex,
                  } as CSSProperties
                }
                onClick={() => onSelectTable(item.table.id)}
                aria-label={`Selecionar ${
                  item.table.name ?? `Mesa ${item.table.code}`
                }`}
              >
                <span className="floor-table-shadow" />
                <span className={`floor-table-base shape-${item.shape}`} />

                <span className="floor-table-content">
                  <strong>{item.table.name ?? `Mesa ${item.table.code}`}</strong>
                  <small>{statusLabel[item.table.status]}</small>
                  <em>{item.table.capacity} lugares</em>
                </span>
              </button>
            ))}
          </div>
        </div>

        <aside className="floor-inspector">
          {selectedTable ? (
            <SelectedTablePanel
              table={selectedTable}
              onChangeStatus={onChangeStatus}
            />
          ) : (
            <div className="floor-inspector-empty">
              <SquareMousePointer size={34} />
              <strong>Selecione uma mesa</strong>
              <span>
                O painel exibirá estado, capacidade, sessão atual e ações
                rápidas.
              </span>
            </div>
          )}
        </aside>
      </div>

      <div className="floor-map-legend">
        <LegendItem status="AVAILABLE" label="Disponível" />
        <LegendItem status="OCCUPIED" label="Ocupada" />
        <LegendItem status="ORDER_IN_PROGRESS" label="Em preparo" />
        <LegendItem status="WAITING_PAYMENT" label="Pagamento" />
        <LegendItem status="DIRTY" label="Suja" />
        <LegendItem status="BLOCKED" label="Bloqueada" />
      </div>
    </div>
  );
}

function SelectedTablePanel({
  table,
  onChangeStatus,
}: {
  table: RestaurantTable;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => void | Promise<void>;
}) {
  const currentSession = table.sessions?.[0] ?? null;
  const hasOpenSession = Boolean(table.currentSessionId || currentSession);

  const canBlock = !hasOpenSession && table.status !== 'BLOCKED';
  const canRelease = !hasOpenSession && table.status === 'BLOCKED';
  const canClean = !hasOpenSession && table.status === 'DIRTY';
  const canCallService = !hasOpenSession && table.status === 'AVAILABLE';

  return (
    <div className="selected-table-panel">
      <div className={`selected-status-orb ${statusClass(table.status)}`}>
        <Armchair size={24} />
      </div>

      <div>
        <span className="panel-kicker">Mesa selecionada</span>
        <h3>{table.name ?? `Mesa ${table.code}`}</h3>
        <p>{statusHint[table.status]}</p>
      </div>

      <div className="selected-table-grid">
        <InfoTile label="Código" value={table.code} />
        <InfoTile label="Status" value={statusLabel[table.status]} />
        <InfoTile label="Capacidade" value={`${table.capacity} lugares`} />
        <InfoTile label="Área" value={table.floorArea?.name ?? 'Sem área'} />
      </div>

      {currentSession && (
        <div className="session-mini-card">
          <Users size={18} />
          <div>
            <strong>Sessão aberta</strong>
            <span>
              {currentSession.partySize ?? table.capacity} pessoas ·{' '}
              {new Date(currentSession.openedAt).toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          </div>
        </div>
      )}

      <div className="selected-actions">
        {hasOpenSession && (
          <div className="operational-hint">
            Esta mesa tem atendimento aberto. Para bloquear ou liberar, primeiro
            finalize a conta e feche a sessão.
          </div>
        )}

        {canBlock && (
          <button onClick={() => void onChangeStatus(table, 'BLOCKED')}>
            Bloquear
          </button>
        )}

        {canRelease && (
          <button onClick={() => void onChangeStatus(table, 'AVAILABLE')}>
            Liberar
          </button>
        )}

        {canClean && (
          <button onClick={() => void onChangeStatus(table, 'AVAILABLE')}>
            Limpar mesa
          </button>
        )}

        {canCallService && (
          <button onClick={() => void onChangeStatus(table, 'WAITING_SERVICE')}>
            Chamar atendimento
          </button>
        )}
      </div>
    </div>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="info-tile">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function LegendItem({
  status,
  label,
}: {
  status: TableStatus;
  label: string;
}) {
  return (
    <span className="legend-item">
      <i className={statusClass(status)} />
      {label}
    </span>
  );
}

function buildVisualTable(table: RestaurantTable, index: number): VisualTable {
  const object = table.floorObjects?.[0] ?? null;
  const metadata = toRecord(object?.metadata);

  const fallback = fallbackPosition(index);
  const shape = stringFrom(metadata.shape, 'round');

  return {
    table,
    x: numberFrom(object?.x, fallback.x),
    y: numberFrom(object?.y, fallback.y),
    width: numberFrom(object?.width, fallback.width),
    height: numberFrom(object?.height, fallback.height),
    rotation: numberFrom(object?.rotation, 0),
    zIndex: numberFrom(object?.zIndex, index + 1),
    shape,
    hasRealObject: Boolean(object),
  };
}

function fallbackPosition(index: number) {
  const columns = 5;
  const col = index % columns;
  const row = Math.floor(index / columns);

  return {
    x: 120 + col * 150 + (row % 2) * 44,
    y: 120 + row * 132,
    width: 108,
    height: 88,
  };
}

function statusClass(status: TableStatus) {
  return `table-status-${status.toLowerCase().replaceAll('_', '-')}`;
}

function numberFrom(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringFrom(value: unknown, fallback: string) {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return value as Record<string, unknown>;
}