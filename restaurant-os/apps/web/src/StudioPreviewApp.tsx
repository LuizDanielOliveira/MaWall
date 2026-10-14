import { DialogPresence, DialogSurface } from "./ui/dialog-presence";
import { useTranslation } from 'react-i18next';
import { studioT } from './i18n/studio-copy';
import { useMemo, useRef, useState } from 'react';
import { Bell, Box, ChefHat, Gamepad2, Grid2X2, LogOut, Map, Moon, Play, Search, Settings, UtensilsCrossed, Wine, X } from 'lucide-react';
import '@fontsource-variable/hanken-grotesk';
import '@fontsource-variable/space-grotesk';
import { SalonStudio } from './components/floor-map/SalonStudio';
import { createStudioDemo } from './components/floor-map/salon-studio-demo';
import { validateImportedDocument, type StudioDocument } from './components/floor-map/salon-studio-model';
import type { RestaurantTable } from './lib/api';
import { formatMoney } from './ui/formatters';
import './studio-preview.css';

const STORAGE_KEY = 'mawall-salon-studio-demo-v4-materials';
const STATUS_KEYS: Record<RestaurantTable['status'], string> = {
  AVAILABLE: 'operation.previewStatusAVAILABLE',
  OCCUPIED: 'operation.previewStatusOCCUPIED',
  ORDER_IN_PROGRESS: 'operation.previewStatusORDER_IN_PROGRESS',
  WAITING_PAYMENT: 'operation.previewStatusWAITING_PAYMENT',
  DIRTY: 'operation.previewStatusDIRTY',
  BLOCKED: 'operation.previewStatusBLOCKED',
  WAITING_SERVICE: 'operation.previewStatusWAITING_SERVICE'
};

export function StudioPreviewApp() {
  useTranslation();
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
  const [simulationNotice, setSimulationNotice] = useState<{ kind: 'opened' | 'closed'; code: string; count?: number } | null>(null);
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
    setSimulationNotice({ kind: 'opened', code: String(simulationTable.code), count: partySize });
  }

  function closeSimulatedTable() {
    if (!simulationTable?.currentSessionId) return;
    setTables((current) => current.map((entry) => entry.id === simulationTable.id && entry.currentSessionId ? {
      ...entry, status: 'DIRTY', currentSessionId: null, sessions: [],
    } : entry));
    setSimulationNotice({ kind: 'closed', code: String(simulationTable.code) });
  }

  function closeTable() {
    setTableId(null);
    if (returnFocus.current?.isConnected) returnFocus.current.focus();
  }

  return <div className="studio-preview-shell">
    <nav className="studio-preview-rail" aria-label="Mawall"><div className="studio-preview-logo"><UtensilsCrossed size={23} /></div><div className="studio-preview-rail-items"><Grid2X2 /><Search /><span className="is-active"><Map /></span><ChefHat /><Wine /><Box /><Settings /></div><span className="studio-preview-avatar">L</span></nav>
    <div className="studio-preview-content">
      <header className="studio-preview-header">
        <div><span>{studioT('operation.realtimeTables')}</span><h1>{studioT('operation.floorMap')}</h1></div>
        <div className="studio-preview-header-right">
          <button ref={simulationButton} type="button" className="studio-preview-simulate" aria-expanded={simulatorOpen} aria-controls="studio-preview-simulator" onClick={() => setSimulatorOpen((open) => !open)}><Gamepad2 size={17} /><span>{studioT('operation.previewSimulate')}</span></button>
          <span className="studio-preview-local"><i />{studioT('operation.previewLocal')}</span><Bell size={19} /><Moon size={19} />
        </div>
        {simulatorOpen && <section id="studio-preview-simulator" className="studio-preview-simulator" aria-label={studioT('operation.previewSimulator')} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeSimulator(); } }}>
          <div className="studio-preview-simulator-heading"><div><span>{studioT('operation.previewDemo')}</span><h2>{studioT('operation.previewExperience')}</h2></div><button type="button" className="studio-preview-simulator-close" aria-label={studioT('operation.previewCloseSimulator')} onClick={closeSimulator}><X size={18} /></button></div>
          <p>{studioT('operation.previewHelp')}</p>
          <div className="studio-preview-simulator-fields">
            <label>{studioT('operation.table')}<select value={simulationTableId} autoFocus onChange={(event) => { setSimulationTableId(event.target.value); setSimulationNotice(null); }}>{tables.map((entry) => <option key={entry.id} value={entry.id}>{studioT('operation.previewTableOption', { code: entry.code, status: studioT(STATUS_KEYS[entry.status]) })}</option>)}</select></label>
            <label>{studioT('operation.previewPeople')}<select value={simulationSession?.partySize ?? partySize} disabled={Boolean(simulationTable?.currentSessionId)} onChange={(event) => setPartySize(Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map((count) => <option key={count} value={count}>{studioT('operation.people', { count })}</option>)}</select></label>
          </div>
          <div className="studio-preview-simulator-actions"><button type="button" onClick={openSimulatedTable} disabled={!canOpenSimulation}><Play size={15} />{studioT('operation.previewOpenTable')}</button><button type="button" onClick={closeSimulatedTable} disabled={!simulationTable?.currentSessionId}><LogOut size={15} />{studioT('operation.previewCloseTable')}</button></div>
          <div className="studio-preview-simulator-notice" role="status" aria-live="polite">{simulationNotice ? simulationNotice.kind === 'opened' ? studioT('operation.previewOpened', { code: simulationNotice.code, count: simulationNotice.count }) : studioT('operation.previewClosed', { code: simulationNotice.code }) : simulationTable?.currentSessionId ? studioT('operation.previewOccupied') : simulationTable?.status === 'BLOCKED' ? studioT('operation.previewBlocked') : studioT('operation.previewChoose')}</div>
        </section>}
      </header>
      <div className="studio-preview-main"><SalonStudio initialDocument={document} tables={tables} canEdit writable local onSave={async (next) => { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); setDocument(next); return next; }} onOpenTable={(id) => { returnFocus.current = window.document.activeElement instanceof HTMLElement ? window.document.activeElement : null; setTableId(id); }} /></div>
    </div>
    <DialogPresence>{table && <div className="studio-preview-dialog-backdrop" onClick={closeTable}><DialogSurface as="section" className="studio-preview-dialog" role="dialog" aria-modal="true" aria-label={studioT('operation.previewBill', { code: table.code })} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeTable(); } else if (event.key === 'Tab') { event.preventDefault(); event.currentTarget.querySelector('button')?.focus(); } }}><button type="button" aria-label={studioT('operation.previewCloseBill')} onClick={closeTable} autoFocus><X size={20} /></button><span>{studioT('operation.previewLocalDemo')}</span><h2>{studioT('operation.tableName', { code: table.code })}</h2><p>{studioT('operation.previewBillHelp')}</p><dl><dt>{studioT('operation.previewStatus')}</dt><dd>{studioT(STATUS_KEYS[table.status])}</dd><dt>{studioT('operation.previewCapacity')}</dt><dd>{studioT('operation.capacity', { count: table.capacity })}</dd><dt>{studioT('operation.previewParty')}</dt><dd>{session?.partySize ?? 0}</dd><dt>{studioT('operation.previewConsumption')}</dt><dd>{formatMoney(session?.bill?.totalCents ?? 0)}</dd></dl></DialogSurface></div>}</DialogPresence>
  </div>;
}
