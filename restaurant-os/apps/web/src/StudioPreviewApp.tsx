import { useMemo, useRef, useState } from 'react';
import { Bell, Box, ChefHat, Gamepad2, Grid2X2, LogOut, Map, Moon, Play, Search, Settings, UtensilsCrossed, Wine, X } from 'lucide-react';
import '@fontsource-variable/hanken-grotesk';
import '@fontsource-variable/space-grotesk';
import { SalonStudio } from './components/floor-map/SalonStudio';
import { createStudioDemo } from './components/floor-map/salon-studio-demo';
import { validateImportedDocument, type StudioDocument } from './components/floor-map/salon-studio-model';
import type { RestaurantTable } from './lib/api';
import './studio-preview.css';

const STORAGE_KEY = 'mawall-salon-studio-demo-v4-materials';
const STATUS_LABEL: Record<RestaurantTable['status'], string> = {
  AVAILABLE: 'Livre', OCCUPIED: 'Ocupada', ORDER_IN_PROGRESS: 'Em atendimento',
  WAITING_PAYMENT: 'Aguardando pagamento', DIRTY: 'Em limpeza', BLOCKED: 'Bloqueada', WAITING_SERVICE: 'Aguardando atendimento',
};

export function StudioPreviewApp() {
  const demo = useMemo(createStudioDemo, []);
  const [document, setDocument] = useState<StudioDocument>(() => {
    try { const saved = localStorage.getItem(STORAGE_KEY); return saved ? validateImportedDocument(JSON.parse(saved)) : demo.document; }
    catch { return demo.document; }
  });
  // Attendance is ephemeral. It never enters the layout, browser storage or a restaurant API.
  const [tables, setTables] = useState<RestaurantTable[]>(() => structuredClone(demo.tables));
  const [tableId, setTableId] = useState<string | null>(null);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simulationTableId, setSimulationTableId] = useState(demo.tables.find((table) => table.status === 'AVAILABLE')?.id ?? demo.tables[0]?.id ?? '');
  const [partySize, setPartySize] = useState(2);
  const [simulationNotice, setSimulationNotice] = useState('');
  const simulationButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const sessionSequence = useRef(0);
  const table = tables.find((entry) => entry.id === tableId);
  const session = table?.sessions?.find((entry) => entry.id === table.currentSessionId);
  const simulationTable = tables.find((entry) => entry.id === simulationTableId);
  const simulationSession = simulationTable?.sessions?.find((entry) => entry.id === simulationTable.currentSessionId);
  const canOpenSimulation = Boolean(simulationTable && !simulationTable.currentSessionId && simulationTable.status !== 'BLOCKED');

  function closeSimulator() {
    setSimulatorOpen(false);
    simulationButton.current?.focus();
  }

  function openSimulatedTable() {
    if (!simulationTable || !canOpenSimulation) return;
    const id = `demo-arcade-session-${Date.now()}-${++sessionSequence.current}`;
    const openedAt = new Date().toISOString();
    setTables((current) => current.map((entry) => entry.id === simulationTable.id && !entry.currentSessionId && entry.status !== 'BLOCKED' ? {
      ...entry, status: 'OCCUPIED', currentSessionId: id,
      sessions: [{ id, partySize, waiterId: null, openedAt, status: 'OPEN', bill: { id: `${id}-bill`, status: 'OPEN', totalCents: 0, paidCents: 0 } }],
    } : entry));
    setSimulationNotice(`Mesa ${simulationTable.code} aberta com ${partySize} ${partySize === 1 ? 'pessoa' : 'pessoas'}.`);
  }

  function closeSimulatedTable() {
    if (!simulationTable?.currentSessionId) return;
    setTables((current) => current.map((entry) => entry.id === simulationTable.id && entry.currentSessionId ? {
      ...entry, status: 'DIRTY', currentSessionId: null, sessions: [],
    } : entry));
    setSimulationNotice(`Mesa ${simulationTable.code} encerrada. Agora está em limpeza.`);
  }

  function closeTable() {
    setTableId(null);
    if (returnFocus.current?.isConnected) returnFocus.current.focus();
  }

  return <div className="studio-preview-shell">
    <nav className="studio-preview-rail" aria-label="Mawall"><div className="studio-preview-logo"><UtensilsCrossed size={23} /></div><div className="studio-preview-rail-items"><Grid2X2 /><Search /><span className="is-active"><Map /></span><ChefHat /><Wine /><Box /><Settings /></div><span className="studio-preview-avatar">L</span></nav>
    <div className="studio-preview-content">
      <header className="studio-preview-header">
        <div><span>Mesas em tempo real</span><h1>Mapa do salão</h1></div>
        <div className="studio-preview-header-right">
          <button ref={simulationButton} type="button" className="studio-preview-simulate" aria-expanded={simulatorOpen} aria-controls="studio-preview-simulator" onClick={() => setSimulatorOpen((open) => !open)}><Gamepad2 size={17} /><span>Simular atendimento</span></button>
          <span className="studio-preview-local"><i />Prévia local</span><Bell size={19} /><Moon size={19} />
        </div>
        {simulatorOpen && <section id="studio-preview-simulator" className="studio-preview-simulator" aria-label="Simulador de atendimento" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeSimulator(); } }}>
          <div className="studio-preview-simulator-heading"><div><span>DEMONSTRAÇÃO</span><h2>Experimente a chegada e a saída.</h2></div><button type="button" className="studio-preview-simulator-close" aria-label="Fechar simulador" onClick={closeSimulator}><X size={18} /></button></div>
          <p>Abra e encerre uma mesa em Operação, no Salão principal. Os bonecos representam o atendimento; não acompanham pessoas reais.</p>
          <div className="studio-preview-simulator-fields">
            <label>Mesa<select value={simulationTableId} autoFocus onChange={(event) => { setSimulationTableId(event.target.value); setSimulationNotice(''); }}>{tables.map((entry) => <option key={entry.id} value={entry.id}>Mesa {entry.code} · {STATUS_LABEL[entry.status]}</option>)}</select></label>
            <label>Pessoas<select value={simulationSession?.partySize ?? partySize} disabled={Boolean(simulationTable?.currentSessionId)} onChange={(event) => setPartySize(Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map((count) => <option key={count} value={count}>{count} {count === 1 ? 'pessoa' : 'pessoas'}</option>)}</select></label>
          </div>
          <div className="studio-preview-simulator-actions"><button type="button" onClick={openSimulatedTable} disabled={!canOpenSimulation}><Play size={15} />Abrir mesa</button><button type="button" onClick={closeSimulatedTable} disabled={!simulationTable?.currentSessionId}><LogOut size={15} />Encerrar mesa</button></div>
          <div className="studio-preview-simulator-notice" role="status" aria-live="polite">{simulationNotice || (simulationTable?.currentSessionId ? 'Esta mesa está ocupada. Encerre para experimentar a saída.' : simulationTable?.status === 'BLOCKED' ? 'Esta mesa está bloqueada. Escolha outra para experimentar.' : 'Escolha uma mesa livre e o tamanho do grupo.')}</div>
        </section>}
      </header>
      <div className="studio-preview-main"><SalonStudio initialDocument={document} tables={tables} canEdit writable local onSave={async (next) => { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); setDocument(next); return next; }} onOpenTable={(id) => { returnFocus.current = window.document.activeElement instanceof HTMLElement ? window.document.activeElement : null; setTableId(id); }} /></div>
    </div>
    {table && <div className="studio-preview-dialog-backdrop" onClick={closeTable}><section className="studio-preview-dialog" role="dialog" aria-modal="true" aria-label={`Comanda da mesa ${table.code}`} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeTable(); } else if (event.key === 'Tab') { event.preventDefault(); event.currentTarget.querySelector('button')?.focus(); } }}><button type="button" aria-label="Fechar comanda" onClick={closeTable} autoFocus><X size={20} /></button><span>DEMONSTRAÇÃO LOCAL</span><h2>Mesa {table.code}</h2><p>No sistema, este botão abre a comanda real dessa mesa pelo fluxo já existente do Mawall.</p><dl><dt>Situação</dt><dd>{STATUS_LABEL[table.status]}</dd><dt>Capacidade</dt><dd>{table.capacity} lugares</dd><dt>Pessoas na mesa</dt><dd>{session?.partySize ?? 0}</dd><dt>Consumo ilustrativo</dt><dd>{((session?.bill?.totalCents ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</dd></dl></section></div>}
  </div>;
}
