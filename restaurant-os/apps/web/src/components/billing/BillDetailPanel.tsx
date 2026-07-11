import {
  ArrowRight,
  CircleDollarSign,
  FileText,
  MapPin,
  ReceiptText,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, type Bill, type PaymentMethod } from '../../lib/api';
import { useBranchSettingsContext } from '../../app/settings-context';
import { PrintButton } from '../documents/PrintButton';
import { paymentMethodLabel } from '../documents/documents.utils';
import { BillItemsList } from './BillItemsList';
import { BillPaymentsList } from './BillPaymentsList';
import { BillStatusPill } from './BillStatusPill';
import { BillTimeline } from './BillTimeline';
import { RegisterPaymentForm } from './RegisterPaymentForm';
import {
  formatBillDateTime,
  formatMoney,
  getBillTableLabel,
  getBillWorkflowState,
  getPaymentRequestedAt,
  getRemainingCents,
  shortBillId,
  shortSessionId,
} from './billing.utils';

type Confirmation = 'close-bill' | 'close-session' | null;

export function BillDetailPanel({
  bill,
  loading,
  busyAction,
  permissions,
  allowCourtesy = true,
  onRequestPayment,
  onRegisterPayment,
  onCloseBill,
  onCloseSession,
  onOpenTable,
  onClose,
}: {
  bill: Bill | null;
  loading: boolean;
  busyAction: string | null;
  permissions: {
    canRequestPayment: boolean;
    canRegisterPayment: boolean;
    canCloseBill: boolean;
    canCloseSession: boolean;
  };
  allowCourtesy?: boolean;
  onRequestPayment: () => Promise<boolean>;
  onRegisterPayment: (payment: {
    method: PaymentMethod;
    amountCents: number;
    note?: string;
  }) => Promise<boolean>;
  onCloseBill: () => Promise<boolean>;
  onCloseSession: () => Promise<boolean>;
  onOpenTable: (tableId: string) => void;
  onClose: () => void;
}) {
  const { settings } = useBranchSettingsContext();
  const canPrintBill = settings?.printCustomerBill ?? true;
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const workflow = useMemo(
    () => (bill ? getBillWorkflowState(bill, bill.session) : null),
    [bill],
  );

  useEffect(() => {
    setConfirmation(null);
  }, [bill?.id]);

  if (loading) {
    return <aside className="bill-detail-panel is-empty">Carregando detalhe...</aside>;
  }

  if (!bill || !workflow) {
    return (
      <aside className="bill-detail-panel is-empty">
        <CircleDollarSign size={26} />
        <strong>Selecione uma conta</strong>
        <span>Itens, pagamentos e ações aparecem aqui.</span>
      </aside>
    );
  }

  const remaining = getRemainingCents(bill);
  const requestedAt = getPaymentRequestedAt(bill);
  const tableId = bill.session?.table?.id ?? bill.session?.tableId;
  const actionPermission =
    workflow.primaryAction === 'request-payment'
      ? permissions.canRequestPayment
      : workflow.primaryAction === 'register-payment'
        ? permissions.canRegisterPayment
        : workflow.primaryAction === 'close-bill'
          ? permissions.canCloseBill
          : workflow.primaryAction === 'close-session'
            ? permissions.canCloseSession
            : true;
  const blockedReason = !actionPermission
    ? 'Seu perfil não tem permissão para esta ação.'
    : workflow.blockedReasons[0];

  async function confirmAction() {
    const success =
      confirmation === 'close-bill'
        ? await onCloseBill()
        : await onCloseSession();
    if (success) setConfirmation(null);
  }

  return (
    <aside className="bill-detail-panel">
      <header className="bill-detail-header">
        <div>
          <span>Conta {shortBillId(bill.id)}</span>
          <h3>{getBillTableLabel(bill)}</h3>
        </div>
        <button title="Fechar detalhe" onClick={onClose}>
          <X size={17} />
        </button>
      </header>

      <div className="bill-detail-status">
        <BillStatusPill status={bill.status} />
        {bill.tableSessionId ? (
          <span>Sessão {shortSessionId(bill.tableSessionId)}</span>
        ) : (
          <span>{bill.channel === 'DELIVERY' ? 'Pedido para entrega' : bill.channel === 'TAKEAWAY' ? 'Pedido para retirada' : 'Venda de balcão'}</span>
        )}
        <span>Aberta em {formatBillDateTime(bill.createdAt)}</span>
        {requestedAt && (
          <span>Solicitada em {formatBillDateTime(requestedAt)}</span>
        )}
      </div>

      <div className="bill-financial-summary">
        <div>
          <span>Subtotal</span>
          <strong>{formatMoney(bill.subtotalCents)}</strong>
        </div>
        <div>
          <span>Serviço</span>
          <strong>{formatMoney(bill.serviceFeeCents)}</strong>
        </div>
        <div>
          <span>Desconto</span>
          <strong>{formatMoney(bill.discountCents)}</strong>
        </div>
        <div>
          <span>Total</span>
          <strong>{formatMoney(bill.totalCents)}</strong>
        </div>
        <div>
          <span>Pago</span>
          <strong>{formatMoney(bill.paidCents)}</strong>
        </div>
        <div className={remaining > 0 ? 'is-pending' : 'is-settled'}>
          <span>Restante</span>
          <strong>{formatMoney(remaining)}</strong>
        </div>
      </div>

      <section className="bill-workflow-action">
        <div>
          <span>Próxima ação</span>
          <strong>{workflow.title}</strong>
          <p>{blockedReason || workflow.description}</p>
        </div>

        {workflow.primaryAction === 'request-payment' && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => void onRequestPayment()}
          >
            <ReceiptText size={16} />
            {busyAction === 'request-payment' ? 'Solicitando...' : 'Pedir conta'}
          </button>
        )}

        {workflow.primaryAction === 'close-bill' && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => setConfirmation('close-bill')}
          >
            Fechar conta <ArrowRight size={16} />
          </button>
        )}

        {workflow.primaryAction === 'close-session' && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => setConfirmation('close-session')}
          >
            Fechar sessão <ArrowRight size={16} />
          </button>
        )}
      </section>

      {workflow.primaryAction === 'register-payment' && (
        <RegisterPaymentForm
          remainingCents={remaining}
          disabled={!permissions.canRegisterPayment}
          busy={busyAction === 'register-payment'}
          allowCourtesy={allowCourtesy}
          allowOverpayment={settings?.allowOverpayment ?? false}
          onSubmit={onRegisterPayment}
        />
      )}

      {confirmation && (
        <div className="billing-confirmation">
          <strong>
            {confirmation === 'close-bill'
              ? 'Fechar esta conta?'
              : `Fechar sessão da ${getBillTableLabel(bill)}?`}
          </strong>
          <span>
            {confirmation === 'close-bill'
              ? 'Depois disso ela não poderá receber novos pagamentos.'
              : 'A mesa será marcada como suja e seguirá para limpeza.'}
          </span>
          <div>
            <button onClick={() => setConfirmation(null)}>Cancelar</button>
            <button
              className="is-primary"
              disabled={Boolean(busyAction)}
              onClick={() => void confirmAction()}
            >
              Confirmar
            </button>
          </div>
        </div>
      )}

      <section className="bill-detail-section">
        <header>
          <strong>Itens da conta</strong>
          <span>{bill.items?.length ?? 0} lançamentos</span>
        </header>
        <BillItemsList items={bill.items ?? []} />
      </section>

      <section className="bill-detail-section">
        <header>
          <strong>Pagamentos registrados</strong>
          <span>{bill.payments?.length ?? 0} registros</span>
        </header>
        <BillPaymentsList payments={bill.payments ?? []} />
      </section>

      <section className="bill-detail-section bill-documents">
        <header>
          <strong>Documentos</strong>
          <span>Imprimir / pré-visualizar</span>
        </header>
        <div className="bill-doc-actions">
          {bill.status !== 'CANCELLED' && (
            <PrintButton
              load={(token) => api.documents.preBill(token, bill.id)}
              reference={{ type: 'bill', id: bill.id }}
              permission="document.print_bill"
              enabled={canPrintBill}
              label="Pré-conta"
              icon={<ReceiptText size={15} />}
            />
          )}
          {(bill.status === 'PAID' || bill.status === 'CLOSED') && (
            <PrintButton
              load={(token) => api.documents.finalBill(token, bill.id)}
              reference={{ type: 'bill', id: bill.id }}
              permission="document.print_bill"
              enabled={canPrintBill}
              label="Conta final"
              variant="primary"
              icon={<FileText size={15} />}
            />
          )}
        </div>
        {(bill.payments?.length ?? 0) > 0 && (
          <ul className="bill-doc-receipts">
            {bill.payments!.map((payment) => (
              <li key={payment.id}>
                <span>
                  {paymentMethodLabel(payment.method)} ·{' '}
                  {formatMoney(payment.amountCents)}
                </span>
                <PrintButton
                  load={(token) =>
                    api.documents.paymentReceipt(token, payment.id)
                  }
                  reference={{ type: 'payment', id: payment.id }}
                  permission="document.print_bill"
                  enabled={canPrintBill}
                  label="Recibo"
                  variant="chip"
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <BillTimeline bill={bill} />

      {tableId && (
        <button className="bill-open-table" onClick={() => onOpenTable(tableId)}>
          <MapPin size={15} /> Abrir mesa relacionada
        </button>
      )}
    </aside>
  );
}
