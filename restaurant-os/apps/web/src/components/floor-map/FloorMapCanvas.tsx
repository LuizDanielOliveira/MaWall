import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Armchair,
  Edit3,
  Grip,
  Layers3,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent,
} from 'react';
import {
  api,
  type FloorMap,
  type FloorMapLayoutObjectInput,
  type FloorObject,
  type RestaurantTable,
  type TableStatus,
} from '../../lib/api';

type FloorMapCanvasProps = {
  token: string | null;
  tables: RestaurantTable[];
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => void | Promise<void>;
  onRefresh: () => Promise<void> | void;
};

type TableLayout = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  shape: string;
  locked: boolean;
};

type VisualTable = TableLayout & {
  table: RestaurantTable;
  hasRealObject: boolean;
};

type PointerDraft = {
  tableId: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  moved: boolean;
};

type NewTableDraft = {
  code: string;
  name: string;
  capacity: number;
  minCapacity: number;
  x: number;
  y: number;
  width: number;
  height: number;
  shape: string;
};

const DRAG_THRESHOLD = 7;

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

const shapeLabels: Record<string, string> = {
  round: 'Redonda',
  square: 'Quadrada',
  rect: 'Retangular',
};

function createEmptyNewTableDraft(tablesCount: number): NewTableDraft {
  return {
    code: String(tablesCount + 1).padStart(2, '0'),
    name: `Mesa ${tablesCount + 1}`,
    capacity: 4,
    minCapacity: 1,
    x: 140,
    y: 140,
    width: 108,
    height: 88,
    shape: 'round',
  };
}

export function FloorMapCanvas({
  token,
  tables,
  selectedTableId,
  onSelectTable,
  onChangeStatus,
  onRefresh,
}: FloorMapCanvasProps) {
  const queryClient = useQueryClient();
  const pointerRef = useRef<PointerDraft | null>(null);

  const [editorMode, setEditorMode] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [gridSize, setGridSize] = useState(20);
  const [draftLayouts, setDraftLayouts] = useState<Record<string, TableLayout>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTableDraft, setNewTableDraft] = useState<NewTableDraft>(() =>
    createEmptyNewTableDraft(tables.length),
  );
  const [tableDraft, setTableDraft] = useState({
    code: '',
    name: '',
    capacity: 4,
    minCapacity: 1,
    sortOrder: 0,
  });

  const activeMapQuery = useQuery({
    queryKey: ['floor-map', 'active'],
    queryFn: () => api.activeFloorMap(token as string),
    enabled: Boolean(token),
    retry: false,
  });

  const activeMap = activeMapQuery.data ?? null;

  const baseVisualTables = useMemo(() => {
    return tables
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
      .map((table, index) => buildVisualTable(table, index, activeMap));
  }, [tables, activeMap]);

  useEffect(() => {
    const next: Record<string, TableLayout> = {};

    baseVisualTables.forEach((item) => {
      next[item.table.id] = {
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        rotation: item.rotation,
        zIndex: item.zIndex,
        shape: item.shape,
        locked: item.locked,
      };
    });

    setDraftLayouts(next);
    setDirty(false);
    setMessage(null);
  }, [activeMap?.id, activeMap?.version, tables.length]);

  useEffect(() => {
    setNewTableDraft(createEmptyNewTableDraft(tables.length));
  }, [tables.length]);

  const visualTables = useMemo(() => {
    return baseVisualTables.map((item) => ({
      ...item,
      ...(draftLayouts[item.table.id] ?? {}),
    }));
  }, [baseVisualTables, draftLayouts]);

  const selectedTable = useMemo(() => {
    return tables.find((table) => table.id === selectedTableId) ?? null;
  }, [tables, selectedTableId]);

  const selectedVisualTable = useMemo(() => {
    return visualTables.find((item) => item.table.id === selectedTableId) ?? null;
  }, [selectedTableId, visualTables]);

  useEffect(() => {
    if (!selectedTable) return;

    setTableDraft({
      code: selectedTable.code,
      name: selectedTable.name ?? '',
      capacity: selectedTable.capacity,
      minCapacity: selectedTable.minCapacity ?? 1,
      sortOrder: selectedTable.sortOrder,
    });
  }, [selectedTable?.id]);

  const stageSize = useMemo(() => {
    const mapWidth = numberFrom(activeMap?.data?.width, 1100);
    const mapHeight = numberFrom(activeMap?.data?.height, 680);

    const maxX = Math.max(
      ...visualTables.map((item) => item.x + item.width),
      mapWidth,
    );

    const maxY = Math.max(
      ...visualTables.map((item) => item.y + item.height),
      mapHeight,
    );

    return {
      width: Math.ceil(maxX + 140),
      height: Math.ceil(maxY + 140),
    };
  }, [activeMap?.data, visualTables]);

  const areaCount = new Set(
    tables.map((table) => table.floorArea?.name).filter(Boolean),
  ).size;

  async function refreshMap() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['floor-map'] }),
      queryClient.invalidateQueries({ queryKey: ['tables'] }),
      onRefresh(),
    ]);
  }

  async function ensureActiveMap() {
    if (activeMap) return activeMap;

    if (!token) {
      throw new Error('Token ausente. Faça login novamente.');
    }

    return api.createFloorMap(token, {
      name: 'Layout Principal',
      isActive: true,
      data: {
        version: 1,
        width: 1100,
        height: 680,
        theme: 'clean-operational',
      },
    });
  }

  async function handleCreateTable(event: FormEvent) {
    event.preventDefault();

    if (!token) {
      setMessage('Token ausente. Faça login novamente.');
      return;
    }

    if (!newTableDraft.code.trim()) {
      setMessage('Informe o código da mesa.');
      return;
    }

    const duplicate = tables.some(
      (table) =>
        table.code.trim().toLowerCase() ===
        newTableDraft.code.trim().toLowerCase(),
    );

    if (duplicate) {
      setMessage('Já existe uma mesa com esse código.');
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const table = await api.createTable(token, {
        code: newTableDraft.code.trim(),
        name: newTableDraft.name.trim() || `Mesa ${newTableDraft.code.trim()}`,
        capacity: Number(newTableDraft.capacity),
        minCapacity: Number(newTableDraft.minCapacity),
        sortOrder: tables.length + 1,
      });

      setDraftLayouts((current) => ({
        ...current,
        [table.id]: {
          x: snap(newTableDraft.x),
          y: snap(newTableDraft.y),
          width: Math.max(64, newTableDraft.width),
          height: Math.max(56, newTableDraft.height),
          rotation: 0,
          zIndex: tables.length + 20,
          shape: newTableDraft.shape,
          locked: false,
        },
      }));

      setShowCreateForm(false);
      setDirty(true);
      onSelectTable(table.id);

      await refreshMap();

      setMessage('Mesa criada. Salve o layout para gravar a posição.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Erro ao criar mesa.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateSelectedTable() {
    if (!token || !selectedTable) return;

    setSaving(true);
    setMessage(null);

    try {
      await api.updateTable(token, selectedTable.id, {
        code: tableDraft.code.trim(),
        name: tableDraft.name.trim() || null,
        capacity: Number(tableDraft.capacity),
        minCapacity: Number(tableDraft.minCapacity),
        sortOrder: Number(tableDraft.sortOrder),
      });

      await refreshMap();
      setMessage('Dados da mesa atualizados.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Erro ao alterar mesa.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteSelectedTable() {
    if (!token || !selectedTable) return;

    const hasSession = Boolean(
      selectedTable.currentSessionId || selectedTable.sessions?.length,
    );

    if (hasSession) {
      setMessage('Mesa com sessão ou histórico não deve ser excluída.');
      return;
    }

    const confirmed = window.confirm(
      `Excluir ${selectedTable.name ?? `Mesa ${selectedTable.code}`}? Essa ação só deve ser usada para mesa criada por engano e sem histórico.`,
    );

    if (!confirmed) return;

    setSaving(true);
    setMessage(null);

    try {
      await api.deleteTable(token, selectedTable.id);
      await refreshMap();
      setMessage('Mesa excluída.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Erro ao excluir mesa.');
    } finally {
      setSaving(false);
    }
  }

  function handleRearrange() {
    const next: Record<string, TableLayout> = {};

    visualTables.forEach((item, index) => {
      const fallback = fallbackPosition(index);

      next[item.table.id] = {
        x: fallback.x,
        y: fallback.y,
        width: item.width,
        height: item.height,
        rotation: 0,
        zIndex: index + 10,
        shape: item.shape,
        locked: false,
      };
    });

    setDraftLayouts(next);
    setDirty(true);
    setMessage('Layout reorganizado. Salve para persistir.');
  }

  async function handleSaveLayout() {
    if (!token) {
      setMessage('Token ausente. Faça login novamente.');
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const map = await ensureActiveMap();
      const fixedObjects = preserveFixedObjects(map.objects ?? []);

      const tableObjects: FloorMapLayoutObjectInput[] = visualTables.map(
        (item, index) => ({
          tableId: item.table.id,
          type: 'table',
          label: item.table.name ?? `Mesa ${item.table.code}`,
          x: roundNumber(item.x),
          y: roundNumber(item.y),
          width: roundNumber(item.width),
          height: roundNumber(item.height),
          rotation: roundNumber(item.rotation),
          zIndex: item.zIndex || index + 10,
          locked: item.locked,
          metadata: {
            shape: item.shape,
          },
        }),
      );

      await api.saveFloorMapLayout(token, map.id, {
        objects: [...fixedObjects, ...tableObjects],
        data: {
          version: Number(map.version) + 1,
          width: stageSize.width,
          height: stageSize.height,
          theme: 'clean-operational',
          objectsCount: fixedObjects.length + tableObjects.length,
        },
      });

      setEditorMode(false);
      setDirty(false);
      await refreshMap();
      setMessage('Layout salvo.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Erro ao salvar layout.');
    } finally {
      setSaving(false);
    }
  }

  function cancelEditing() {
    const next: Record<string, TableLayout> = {};

    baseVisualTables.forEach((item) => {
      next[item.table.id] = {
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        rotation: item.rotation,
        zIndex: item.zIndex,
        shape: item.shape,
        locked: item.locked,
      };
    });

    pointerRef.current = null;
    setDraftLayouts(next);
    setEditorMode(false);
    setDirty(false);
    setShowCreateForm(false);
    setMessage(null);
  }

  function updateSelectedLayout(patch: Partial<TableLayout>) {
    if (!selectedTableId) return;

    setDraftLayouts((current) => ({
      ...current,
      [selectedTableId]: {
        ...(current[selectedTableId] ?? defaultLayout()),
        ...patch,
      },
    }));

    setDirty(true);
  }

  function handleNodePointerDown(
    event: PointerEvent<HTMLButtonElement>,
    item: VisualTable,
  ) {
    onSelectTable(item.table.id);

    if (!editorMode || item.locked) {
      return;
    }

    pointerRef.current = {
      tableId: item.table.id,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: item.x,
      originY: item.y,
      moved: false,
    };

    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleNodePointerMove(event: PointerEvent<HTMLButtonElement>) {
    const pointer = pointerRef.current;

    if (!editorMode || !pointer || pointer.pointerId !== event.pointerId) {
      return;
    }

    const deltaX = event.clientX - pointer.startClientX;
    const deltaY = event.clientY - pointer.startClientY;
    const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

    if (!pointer.moved && distance < DRAG_THRESHOLD) {
      return;
    }

    pointer.moved = true;

    const nextX = clamp(
      snap(pointer.originX + deltaX),
      20,
      stageSize.width - 80,
    );

    const nextY = clamp(
      snap(pointer.originY + deltaY),
      20,
      stageSize.height - 80,
    );

    setDraftLayouts((current) => {
      const previous = current[pointer.tableId] ?? defaultLayout();

      return {
        ...current,
        [pointer.tableId]: {
          ...previous,
          x: nextX,
          y: nextY,
        },
      };
    });

    setDirty(true);
  }

  function handleNodePointerUp(event: PointerEvent<HTMLButtonElement>) {
    const pointer = pointerRef.current;

    if (!pointer || pointer.pointerId !== event.pointerId) {
      return;
    }

    pointerRef.current = null;
  }

  function snap(value: number) {
    if (!snapToGrid) return Math.round(value);

    const size = Math.max(4, gridSize);

    return Math.round(value / size) * size;
  }

  const mapUnavailable = activeMapQuery.isError && !activeMap;

  return (
    <div className={editorMode ? 'floor-map-shell is-editor' : 'floor-map-shell'}>
      <div className="floor-map-toolbar">
        <div>
          <strong>Salão visual</strong>
          <span>
            {tables.length} mesas · {areaCount || 1} área
            {areaCount === 1 ? '' : 's'} ·{' '}
            {editorMode ? 'modo edição' : 'modo operação'}
          </span>
        </div>

        <div className="floor-map-editor-actions">
          <span className="floor-map-toolbar-badge">
            <Layers3 size={14} />
            Layout v{activeMap?.version ?? 1}
          </span>

          {!editorMode && (
            <button
              className="map-action-button is-primary"
              onClick={() => setEditorMode(true)}
              disabled={saving}
            >
              <Edit3 size={15} />
              Editar mapa
            </button>
          )}

          {editorMode && (
            <>
              <button
                className="map-action-button"
                onClick={() => setShowCreateForm((current) => !current)}
                disabled={saving}
              >
                <Plus size={15} />
                Nova mesa
              </button>

              <button
                className="map-action-button"
                onClick={handleRearrange}
                disabled={saving}
              >
                <Undo2 size={15} />
                Reorganizar
              </button>

              <button
                className="map-action-button"
                onClick={cancelEditing}
                disabled={saving}
              >
                <X size={15} />
                Cancelar
              </button>

              <button
                className="map-action-button is-primary"
                onClick={() => void handleSaveLayout()}
                disabled={saving || !dirty}
              >
                <Save size={15} />
                {saving ? 'Salvando...' : 'Salvar layout'}
              </button>
            </>
          )}
        </div>
      </div>

      {mapUnavailable && (
        <div className="floor-map-warning">
          <div>
            <strong>Nenhum mapa ativo encontrado.</strong>
            <span>Crie um layout base para começar a posicionar as mesas.</span>
          </div>
          <button
            onClick={() => {
              void ensureActiveMap().then(refreshMap);
            }}
            disabled={saving}
          >
            Criar mapa base
          </button>
        </div>
      )}

      {editorMode && (
        <div className="floor-edit-hint">
          <Grip size={16} />
          Clique apenas seleciona. A mesa só move quando você arrasta de verdade.
          <label>
            <input
              type="checkbox"
              checked={snapToGrid}
              onChange={(event) => setSnapToGrid(event.target.checked)}
            />
            Encaixar na grade
          </label>
          <input
            type="number"
            min={4}
            max={80}
            value={gridSize}
            onChange={(event) => setGridSize(Number(event.target.value))}
          />
        </div>
      )}

      {editorMode && showCreateForm && (
        <form className="floor-create-card" onSubmit={handleCreateTable}>
          <div>
            <span className="panel-kicker">Nova mesa</span>
            <strong>Adicionar mesa ao salão</strong>
          </div>

          <label>
            Código
            <input
              value={newTableDraft.code}
              onChange={(event) =>
                setNewTableDraft((current) => ({
                  ...current,
                  code: event.target.value,
                }))
              }
            />
          </label>

          <label>
            Nome
            <input
              value={newTableDraft.name}
              onChange={(event) =>
                setNewTableDraft((current) => ({
                  ...current,
                  name: event.target.value,
                }))
              }
            />
          </label>

          <label>
            Lugares
            <input
              type="number"
              min={1}
              value={newTableDraft.capacity}
              onChange={(event) =>
                setNewTableDraft((current) => ({
                  ...current,
                  capacity: Number(event.target.value),
                }))
              }
            />
          </label>

          <label>
            Mínimo
            <input
              type="number"
              min={1}
              value={newTableDraft.minCapacity}
              onChange={(event) =>
                setNewTableDraft((current) => ({
                  ...current,
                  minCapacity: Number(event.target.value),
                }))
              }
            />
          </label>

          <label>
            Formato
            <select
              value={newTableDraft.shape}
              onChange={(event) =>
                setNewTableDraft((current) => ({
                  ...current,
                  shape: event.target.value,
                }))
              }
            >
              {Object.entries(shapeLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <button type="submit" disabled={saving}>
            <Plus size={16} />
            Criar mesa
          </button>
        </form>
      )}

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
                  editorMode ? 'is-draggable' : '',
                  item.locked ? 'is-locked' : '',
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
                onPointerDown={(event) => handleNodePointerDown(event, item)}
                onPointerMove={handleNodePointerMove}
                onPointerUp={handleNodePointerUp}
                onPointerCancel={handleNodePointerUp}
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

                {editorMode && item.locked && (
                  <span className="floor-table-lock">
                    <Lock size={13} />
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        <aside className="floor-inspector">
          {selectedTable ? (
            <div className="selected-table-panel">
              <div className={`selected-status-orb ${statusClass(selectedTable.status)}`}>
                <Armchair size={24} />
              </div>

              <div>
                <span className="panel-kicker">
                  {editorMode ? 'Editor da mesa' : 'Mesa selecionada'}
                </span>
                <h3>{selectedTable.name ?? `Mesa ${selectedTable.code}`}</h3>
                <p>{statusHint[selectedTable.status]}</p>
              </div>

              <div className="selected-table-grid">
                <InfoTile label="Código" value={selectedTable.code} />
                <InfoTile label="Status" value={statusLabel[selectedTable.status]} />
                <InfoTile label="Capacidade" value={`${selectedTable.capacity} lugares`} />
                <InfoTile label="Área" value={selectedTable.floorArea?.name ?? 'Sem área'} />
              </div>

              {editorMode && selectedVisualTable && (
                <>
                  <div className="floor-editor-section">
                    <span className="panel-kicker">Dados</span>

                    <div className="floor-editor-form">
                      <label>
                        <span>Código</span>
                        <input
                          value={tableDraft.code}
                          onChange={(event) =>
                            setTableDraft((current) => ({
                              ...current,
                              code: event.target.value,
                            }))
                          }
                        />
                      </label>

                      <label>
                        <span>Nome</span>
                        <input
                          value={tableDraft.name}
                          onChange={(event) =>
                            setTableDraft((current) => ({
                              ...current,
                              name: event.target.value,
                            }))
                          }
                        />
                      </label>

                      <label>
                        <span>Lugares</span>
                        <input
                          type="number"
                          min={1}
                          value={tableDraft.capacity}
                          onChange={(event) =>
                            setTableDraft((current) => ({
                              ...current,
                              capacity: Number(event.target.value),
                            }))
                          }
                        />
                      </label>

                      <label>
                        <span>Mínimo</span>
                        <input
                          type="number"
                          min={1}
                          value={tableDraft.minCapacity}
                          onChange={(event) =>
                            setTableDraft((current) => ({
                              ...current,
                              minCapacity: Number(event.target.value),
                            }))
                          }
                        />
                      </label>
                    </div>

                    <button
                      className="editor-wide-button"
                      onClick={() => void handleUpdateSelectedTable()}
                      disabled={saving}
                    >
                      Salvar dados da mesa
                    </button>
                  </div>

                  <div className="floor-editor-section">
                    <span className="panel-kicker">Posição e forma</span>

                    <div className="floor-editor-form">
                      <label>
                        <span>X</span>
                        <input
                          type="number"
                          value={Math.round(selectedVisualTable.x)}
                          onChange={(event) =>
                            updateSelectedLayout({
                              x: snap(numberFrom(event.target.value, selectedVisualTable.x)),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>Y</span>
                        <input
                          type="number"
                          value={Math.round(selectedVisualTable.y)}
                          onChange={(event) =>
                            updateSelectedLayout({
                              y: snap(numberFrom(event.target.value, selectedVisualTable.y)),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>Largura</span>
                        <input
                          type="number"
                          min={64}
                          value={Math.round(selectedVisualTable.width)}
                          onChange={(event) =>
                            updateSelectedLayout({
                              width: Math.max(
                                64,
                                numberFrom(event.target.value, selectedVisualTable.width),
                              ),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>Altura</span>
                        <input
                          type="number"
                          min={56}
                          value={Math.round(selectedVisualTable.height)}
                          onChange={(event) =>
                            updateSelectedLayout({
                              height: Math.max(
                                56,
                                numberFrom(event.target.value, selectedVisualTable.height),
                              ),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>Rotação</span>
                        <input
                          type="number"
                          value={Math.round(selectedVisualTable.rotation)}
                          onChange={(event) =>
                            updateSelectedLayout({
                              rotation: numberFrom(
                                event.target.value,
                                selectedVisualTable.rotation,
                              ),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>Camada</span>
                        <input
                          type="number"
                          value={selectedVisualTable.zIndex}
                          onChange={(event) =>
                            updateSelectedLayout({
                              zIndex: Number(event.target.value),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>Formato</span>
                        <select
                          value={selectedVisualTable.shape}
                          onChange={(event) =>
                            updateSelectedLayout({ shape: event.target.value })
                          }
                        >
                          {Object.entries(shapeLabels).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="editor-inline-actions">
                      <button
                        onClick={() =>
                          updateSelectedLayout({
                            rotation: 0,
                          })
                        }
                      >
                        <RotateCcw size={15} />
                        Zerar rotação
                      </button>

                      <button
                        onClick={() =>
                          updateSelectedLayout({
                            locked: !selectedVisualTable.locked,
                          })
                        }
                      >
                        <Lock size={15} />
                        {selectedVisualTable.locked ? 'Destravar' : 'Travar'}
                      </button>
                    </div>
                  </div>

                  <div className="floor-editor-danger">
                    <strong>Excluir mesa</strong>
                    <span>
                      Só funciona para mesa sem atendimento, reserva ou histórico.
                    </span>
                    <button
                      onClick={() => void handleDeleteSelectedTable()}
                      disabled={saving}
                    >
                      <Trash2 size={15} />
                      Excluir mesa
                    </button>
                  </div>
                </>
              )}

              {!editorMode && selectedTable.sessions?.[0] && (
                <div className="session-mini-card">
                  <Users size={18} />
                  <div>
                    <strong>Sessão aberta</strong>
                    <span>
                      {selectedTable.sessions[0].partySize ?? selectedTable.capacity}{' '}
                      pessoas ·{' '}
                      {new Date(selectedTable.sessions[0].openedAt).toLocaleTimeString(
                        'pt-BR',
                        {
                          hour: '2-digit',
                          minute: '2-digit',
                        },
                      )}
                    </span>
                  </div>
                </div>
              )}

              {!editorMode && (
                <SelectedActions
                  table={selectedTable}
                  onChangeStatus={onChangeStatus}
                />
              )}
            </div>
          ) : (
            <div className="floor-inspector-empty">
              <Armchair size={34} />
              <strong>Selecione uma mesa</strong>
              <span>Escolha uma mesa no mapa para operar ou editar.</span>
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

      {message && <div className="operation-message">{message}</div>}
    </div>
  );
}

function SelectedActions({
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
    <div className="selected-actions">
      {hasOpenSession && (
        <div className="operational-hint">
          Esta mesa tem atendimento aberto. Para bloquear, liberar ou excluir,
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

function LegendItem({ status, label }: { status: TableStatus; label: string }) {
  return (
    <span className="legend-item">
      <i className={statusClass(status)} />
      {label}
    </span>
  );
}

function buildVisualTable(
  table: RestaurantTable,
  index: number,
  activeMap: FloorMap | null,
): VisualTable {
  const mapObject =
    activeMap?.objects?.find(
      (object) =>
        object.tableId === table.id && (object.type ?? 'table') === 'table',
    ) ?? null;

  const tableObject = table.floorObjects?.[0] ?? null;
  const object = mapObject ?? tableObject;
  const metadata = toRecord(object?.metadata);
  const fallback = fallbackPosition(index);

  return {
    table,
    x: numberFrom(object?.x, fallback.x),
    y: numberFrom(object?.y, fallback.y),
    width: numberFrom(object?.width, fallback.width),
    height: numberFrom(object?.height, fallback.height),
    rotation: numberFrom(object?.rotation, 0),
    zIndex: numberFrom(object?.zIndex, index + 10),
    shape: stringFrom(metadata.shape, fallback.shape),
    locked: Boolean(object?.locked),
    hasRealObject: Boolean(object),
  };
}

function preserveFixedObjects(objects: FloorObject[]): FloorMapLayoutObjectInput[] {
  return objects
    .filter((object) => !object.tableId || (object.type ?? 'object') !== 'table')
    .map((object) => ({
      tableId: object.tableId ?? null,
      type: object.type ?? 'object',
      label: object.label ?? null,
      x: numberFrom(object.x, 0),
      y: numberFrom(object.y, 0),
      width: numberFrom(object.width, 80),
      height: numberFrom(object.height, 80),
      rotation: numberFrom(object.rotation, 0),
      zIndex: numberFrom(object.zIndex, 0),
      locked: Boolean(object.locked),
      metadata: object.metadata ?? null,
    }));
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
    shape: row % 2 === 0 ? 'round' : 'square',
  };
}

function defaultLayout(): TableLayout {
  return {
    x: 120,
    y: 120,
    width: 108,
    height: 88,
    rotation: 0,
    zIndex: 10,
    shape: 'round',
    locked: false,
  };
}

function statusClass(status: TableStatus) {
  return `table-status-${status.toLowerCase().replaceAll('_', '-')}`;
}

function numberFrom(value: unknown, fallback: number) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  return fallback;
}

function stringFrom(value: unknown, fallback: string) {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function roundNumber(value: number) {
  return Math.round(value * 1000) / 1000;
}