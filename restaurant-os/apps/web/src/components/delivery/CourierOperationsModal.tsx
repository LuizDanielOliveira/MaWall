import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Bike, Pencil, Plus, Power, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  api,
  type CourierInput,
  type DeliveryCourier,
} from '../../lib/api';
import { useDialogLifecycle } from '../../ui/dialog-lifecycle';

type Tab = 'team' | 'summary';
type FormState = {
  name: string;
  phone: string;
  vehicle: 'MOTO' | 'BIKE' | 'CAR';
  plate: string;
  document: string;
  notes: string;
};

const emptyForm: FormState = {
  name: '',
  phone: '',
  vehicle: 'MOTO',
  plate: '',
  document: '',
  notes: '',
};

const money = (value: number) =>
  (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const paymentLabel: Record<string, string> = {
  CASH: 'Dinheiro', CREDIT_MACHINE: 'Crédito', DEBIT_MACHINE: 'Débito', PIX_EXTERNAL: 'Pix', VOUCHER: 'Voucher', PREPAID: 'Pré-pago',
};

function CourierVehicleGlyph({ vehicle }: { vehicle: FormState['vehicle'] }) {
  if (vehicle === 'CAR') {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="m7 18 2.4-7.2A2.7 2.7 0 0 1 12 9h8a2.7 2.7 0 0 1 2.6 1.8L25 18" />
        <path d="M5.5 18.5h21v6h-21z" />
        <circle cx="9" cy="25" r="2" />
        <circle cx="23" cy="25" r="2" />
      </svg>
    );
  }
  if (vehicle === 'BIKE') {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="8" cy="23" r="5" />
        <circle cx="24" cy="23" r="5" />
        <path d="m8 23 5-10 5 10H8Zm5-10h6l5 10m-8-14h4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="7" cy="23" r="4" />
      <circle cx="25" cy="23" r="4" />
      <path d="m7 23 6-9h6l6 9M13 14l3 9m1-12h5m-3 3 3 4" />
    </svg>
  );
}

export function CourierOperationsModal({
  token,
  initialTab = 'team',
  onClose,
}: {
  token: string;
  initialTab?: Tab;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [editing, setEditing] = useState<DeliveryCourier | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [cashRegisterId, setCashRegisterId] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  useDialogLifecycle(dialogRef, onClose);

  const couriersQuery = useQuery({
    queryKey: ['delivery', 'couriers', 'manage'],
    queryFn: () => api.deliveryCouriers(token),
  });
  const cashQuery = useQuery({
    queryKey: ['cash-registers', 'courier-summary-options'],
    queryFn: () => api.cashRegisters(token, { page: 1, limit: 50 }),
    enabled: tab === 'summary',
  });
  const summaryQuery = useQuery({
    queryKey: ['delivery', 'couriers', 'summary', cashRegisterId || 'today'],
    queryFn: () =>
      api.deliveryCourierSummary(
        token,
        cashRegisterId ? { cashRegisterId } : undefined,
      ),
    enabled: tab === 'summary',
  });

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['delivery'] }),
      queryClient.invalidateQueries({ queryKey: ['delivery', 'couriers'] }),
    ]);
  };

  const saveMut = useMutation({
    mutationFn: (payload: CourierInput & { name: string }) =>
      editing
        ? api.deliveryUpdateCourier(token, editing.id, payload)
        : api.deliveryCreateCourier(token, payload),
    onSuccess: async () => {
      setMessage(editing ? 'Cadastro atualizado.' : 'Entregador cadastrado.');
      setEditing(null);
      setForm(emptyForm);
      await invalidate();
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Não foi possível salvar.'),
  });
  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: CourierInput }) =>
      api.deliveryUpdateCourier(token, id, body),
    onSuccess: invalidate,
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Não foi possível atualizar.'),
  });
  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: DeliveryCourier['status'] }) =>
      api.deliveryUpdateCourierStatus(token, id, status),
    onSuccess: invalidate,
    onError: (error) => setMessage(error instanceof Error ? error.message : 'Não foi possível alterar o status.'),
  });

  useEffect(() => {
    if (!editing) return;
    setForm({
      name: editing.name,
      phone: editing.phone ?? '',
      vehicle: editing.vehicle as FormState['vehicle'],
      plate: editing.plate ?? '',
      document: editing.document ?? '',
      notes: editing.notes ?? '',
    });
  }, [editing]);

  const sessions = useMemo(() => cashQuery.data?.data ?? [], [cashQuery.data]);
  const summary = summaryQuery.data;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (form.name.trim().length < 2) return;
    saveMut.mutate({
      name: form.name.trim(),
      phone: form.phone.trim(),
      vehicle: form.vehicle,
      plate: form.plate.trim(),
      document: form.document.trim(),
      notes: form.notes.trim(),
    });
  }

  return createPortal(
    <div className="rd-modal-backdrop" data-ui-version="2" data-ui-scope="portal" role="presentation" onMouseDown={onClose}>
      <section
        ref={dialogRef}
        className="rd-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="courier-modal-title"
        aria-describedby="courier-modal-description"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="rd-modal-head">
          <div>
            <span id="courier-modal-description">Operação de última milha</span>
            <h2 id="courier-modal-title"><Bike size={19} /> Entregadores</h2>
          </div>
          <button aria-label="Fechar" onClick={onClose}><X size={18} /></button>
        </header>

        <nav className="rd-modal-tabs" aria-label="Seções de entregadores">
          <button data-autofocus className={tab === 'team' ? 'is-on' : ''} onClick={() => setTab('team')}>
            <Bike size={15} /> Equipe e cadastro
          </button>
          <button className={tab === 'summary' ? 'is-on' : ''} onClick={() => setTab('summary')}>
            <BarChart3 size={15} /> Resumo por período
          </button>
        </nav>

        <div className="rd-modal-scroll">
          {message && <div className="rd-modal-message" role="status">{message}</div>}

        {tab === 'team' ? (
          <div className="rd-team-grid">
            <form className="rd-courier-form" onSubmit={submit}>
              <header>
                <strong>{editing ? 'Editar cadastro' : 'Novo entregador'}</strong>
                <span>Dados operacionais e de identificação.</span>
              </header>
              <label>Nome completo<input required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <div className="rd-form-row">
                <label>Telefone<input inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                <label>Veículo<select value={form.vehicle} onChange={(e) => setForm({ ...form, vehicle: e.target.value as FormState['vehicle'] })}><option value="MOTO">Moto</option><option value="BIKE">Bicicleta</option><option value="CAR">Carro</option></select></label>
              </div>
              <div className="rd-form-row">
                <label>Placa<input maxLength={12} value={form.plate} onChange={(e) => setForm({ ...form, plate: e.target.value.toUpperCase() })} /></label>
                <label>Documento<input maxLength={30} value={form.document} onChange={(e) => setForm({ ...form, document: e.target.value })} /></label>
              </div>
              <label>Observações<textarea maxLength={300} rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
              <div className="rd-form-actions">
                {editing && <button type="button" onClick={() => { setEditing(null); setForm(emptyForm); }}>Cancelar</button>}
                <button className="is-primary" disabled={saveMut.isPending} type="submit"><Plus size={15} /> {saveMut.isPending ? 'Salvando...' : editing ? 'Salvar alterações' : 'Cadastrar'}</button>
              </div>
            </form>

            <div className="rd-team-list">
              <header><strong>Equipe cadastrada</strong><span>{couriersQuery.data?.length ?? 0} pessoas</span></header>
              {couriersQuery.isLoading && <p>Carregando equipe...</p>}
              {couriersQuery.data?.map((courier) => (
                <article key={courier.id} className={!courier.isActive ? 'is-inactive' : ''}>
                  <span className={`rd-team-avatar st-${courier.status}`} aria-hidden="true">
                    <CourierVehicleGlyph vehicle={courier.vehicle as FormState['vehicle']} />
                  </span>
                  <div>
                    <strong>{courier.name}</strong>
                    <small>{courier.plate || courier.phone || 'Sem placa/telefone'} · {courier.activeCount} ativa(s)</small>
                    <span>{!courier.isActive ? 'Cadastro inativo' : courier.status === 'AVAILABLE' ? 'Disponível' : courier.status === 'ON_ROUTE' ? 'Em rota' : 'Offline'}</span>
                  </div>
                  <div className="rd-team-actions">
                    <button title="Editar" onClick={() => setEditing(courier)}><Pencil size={14} /></button>
                    {courier.isActive && courier.status !== 'ON_ROUTE' && (
                      <button title={courier.status === 'AVAILABLE' ? 'Ficar offline' : 'Ficar disponível'} onClick={() => statusMut.mutate({ id: courier.id, status: courier.status === 'AVAILABLE' ? 'OFFLINE' : 'AVAILABLE' })}><Power size={14} /></button>
                    )}
                    <button onClick={() => updateMut.mutate({ id: courier.id, body: { isActive: !courier.isActive } })}>{courier.isActive ? 'Inativar' : 'Ativar'}</button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        ) : (
          <div className="rd-summary">
            <div className="rd-summary-filter">
              <label>Período<select value={cashRegisterId} onChange={(e) => setCashRegisterId(e.target.value)}><option value="">Hoje (00h até agora)</option>{sessions.map((entry) => <option key={entry.cashRegister.id} value={entry.cashRegister.id}>{entry.cashRegister.name} · {new Date(entry.period.openedAt).toLocaleString('pt-BR')} {entry.period.closedAt ? '· fechado' : '· aberto'}</option>)}</select></label>
              <span>{summary ? `${new Date(summary.from).toLocaleString('pt-BR')} — ${new Date(summary.to).toLocaleString('pt-BR')}` : 'Carregando período...'}</span>
            </div>
            {summary && (
              <>
                <div className={`rd-summary-insight is-${summary.insight.status.toLowerCase()}`}>
                  <Sparkles size={17} />
                  <div>
                    <span>Sinapse · decisão explicável</span>
                    <strong>{summary.insight.title}</strong>
                    <p>{summary.insight.message}</p>
                    <small>{summary.insight.evidence.join(' · ')}</small>
                  </div>
                </div>
                <div className="rd-summary-kpis">
                  <div><span>Motoboys operando</span><strong>{summary.totals.couriers}</strong></div>
                  <div><span>Entregas concluídas</span><strong>{summary.totals.delivered}</strong></div>
                  <div><span>Vendas entregues</span><strong>{money(summary.totals.grossCents)}</strong></div>
                  <div><span>Recebido no caixa</span><strong>{money(summary.totals.receivedCents)}</strong></div>
                  <div><span>Taxas de entrega</span><strong>{money(summary.totals.deliveryFeesCents)}</strong></div>
                  <div><span>KM de ida</span><strong>{(summary.totals.outboundDistanceMeters / 1000).toFixed(1)} km</strong></div>
                  <div><span>KM de retorno</span><strong>{(summary.totals.returnDistanceMeters / 1000).toFixed(1)} km</strong></div>
                  <div><span>KM total</span><strong>{(summary.totals.totalDistanceMeters / 1000).toFixed(1)} km</strong></div>
                  <div className={summary.totals.awaitingReturn ? 'is-warning' : ''}><span>Retornos pendentes</span><strong>{summary.totals.awaitingReturn}</strong></div>
                  <div className={summary.totals.reconciliationDifferenceCents ? 'is-warning' : ''}><span>Diferença a conciliar</span><strong>{money(summary.totals.reconciliationDifferenceCents)}</strong></div>
                </div>
                <div className="rd-summary-table-wrap">
                  <table className="rd-summary-table">
                    <thead><tr><th>Entregador</th><th>Entregas</th><th>Vendas</th><th>Recebido</th><th>Ida + volta</th><th>Tempo médio</th><th>No prazo</th><th>Pendências</th></tr></thead>
                    <tbody>{summary.rows.map((row) => <tr key={row.courier.id}><td><strong>{row.courier.name}</strong><small>{row.courier.plate || row.courier.vehicle}</small></td><td>{row.delivered}<small>{row.dispatched} saídas</small></td><td>{money(row.grossCents)}<small>{money(row.deliveryFeesCents)} taxas</small></td><td>{money(row.receivedCents)}<small>{money(row.reconciliationDifferenceCents)} diferença</small></td><td>{(row.totalDistanceMeters / 1000).toFixed(1)} km<small>{(row.outboundDistanceMeters / 1000).toFixed(1)} ida · {(row.returnDistanceMeters / 1000).toFixed(1)} volta</small></td><td>{row.averageDeliveryMinutes == null ? '—' : `${row.averageDeliveryMinutes} min`}</td><td>{row.onTimeRate == null ? '—' : `${row.onTimeRate}%`}<small>{row.lateCount} atraso(s)</small></td><td>{row.awaitingSettlement + row.awaitingReturn}<small>{row.awaitingSettlement} baixa · {row.awaitingReturn} retorno</small></td></tr>)}</tbody>
                  </table>
                </div>
                <section className="rd-delivery-ledger">
                  <header><div><strong>Livro de entregas</strong><span>Rastreabilidade financeira e operacional por pedido</span></div><small>{summary.rows.reduce((sum, row) => sum + row.deliveries.length, 0)} registros</small></header>
                  {summary.rows.filter((row) => row.deliveries.length > 0).map((row) => (
                    <details key={row.courier.id}>
                      <summary><span><strong>{row.courier.name}</strong><small>{row.deliveries.length} entrega(s)</small></span><b>{(row.totalDistanceMeters / 1000).toFixed(1)} km · {money(row.receivedCents)}</b></summary>
                      <div className="rd-ledger-table-wrap"><table><thead><tr><th>Pedido</th><th>Tempo até cliente</th><th>Pagamento</th><th>Recebido / troco</th><th>Ida / volta</th><th>SLA</th><th>Retorno</th></tr></thead><tbody>{row.deliveries.map((delivery) => <tr key={delivery.id}><td><strong>{delivery.code}</strong><small>{money(delivery.totalCents)}</small></td><td>{delivery.travelMinutes == null ? '—' : `${delivery.travelMinutes} min`}<small>{new Date(delivery.deliveredAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small></td><td>{paymentLabel[delivery.paymentMethod ?? delivery.paymentStatus] ?? delivery.paymentStatus}<small>{delivery.cashRegisterId ? 'vinculado ao caixa' : 'sem caixa vinculado'}</small></td><td>{money(delivery.receivedCents)}<small>{money(delivery.changeCents)} troco</small></td><td>{(delivery.outboundMeters / 1000).toFixed(1)} / {(delivery.returnMeters / 1000).toFixed(1)} km<small>{(delivery.totalMeters / 1000).toFixed(1)} km total</small></td><td>{delivery.onTime == null ? '—' : delivery.onTime ? 'No prazo' : 'Atrasada'}</td><td>{delivery.returnedAt ? 'Confirmado' : 'Pendente'}<small>{delivery.returnMinutes == null ? '—' : `${delivery.returnMinutes} min`}</small></td></tr>)}</tbody></table></div>
                    </details>
                  ))}
                </section>
              </>
            )}
          </div>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}
