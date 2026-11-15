/**
 * AS CONFIGURACOES QUE A SINAPSE PODE PREPARAR PARA MUDAR.
 *
 * Lista fechada, campo a campo, do `UpdateBranchSettingsDto`: `settings.manage`
 * sozinho e largo demais (o mesmo papel mexe em usuarios, conta de pagamento,
 * assinatura). Os rotulos sao os da tela de Configuracoes
 * (apps/web/src/i18n/locales/parts/pt-BR.settings.ts), para o card mostrar o
 * nome que o gestor reconhece.
 *
 * Ficam DE FORA: seguranca (`sessionTimeoutMinutes`, `requireStrongPassword`)
 * e regionalizacao (`currency`, `timezone`, `locale` — trocar a moeda nao
 * converte preco nenhum). `sensivel` marca os controles de dinheiro: o card
 * avisa antes da confirmacao.
 *
 * Ficam DE FORA tambem os tres do pronto do pedido no primeiro corte
 * (`readyAuthority`, `readyClockCounter`, `readyOverdueAlert`, 15/11/2026):
 * trocar quem diz que o pedido ficou pronto muda a operacao da cozinha no meio
 * do turno, e essa escolha e do gerente, na tela de Configuracoes. O
 * `settings-catalog.spec.ts` reprova se algum deles entrar aqui.
 */
export type SettingsFieldKind = 'boolean' | 'int' | 'number' | 'enum' | 'color';

export type SettingsField = Readonly<{
  label: string;
  kind: SettingsFieldKind;
  min?: number;
  max?: number;
  unit?: string;
  options?: Readonly<Record<string, string>>;
  sensivel?: true;
}>;

const bool = (label: string, sensivel?: true): SettingsField => ({
  label,
  kind: 'boolean',
  ...(sensivel ? { sensivel } : {}),
});
const minutes = (label: string, min: number, max: number): SettingsField => ({
  label,
  kind: 'int',
  min,
  max,
  unit: 'min',
});

export const AI_EDITABLE_SETTINGS: Readonly<Record<string, SettingsField>> = {
  serviceFeePercent: {
    label: 'Taxa de serviço padrão',
    kind: 'number',
    min: 0,
    max: 100,
    unit: '%',
    sensivel: true,
  },
  allowDiscounts: bool('Permitir descontos', true),
  defaultDiscountLimitPercent: {
    label: 'Limite de desconto',
    kind: 'number',
    min: 0,
    max: 100,
    unit: '%',
    sensivel: true,
  },
  requireDiscountReason: bool('Exigir motivo no desconto'),
  allowCourtesy: bool('Permitir cortesia', true),
  requireCourtesyReason: bool('Exigir motivo na cortesia'),
  allowPartialPayments: bool('Permitir pagamento parcial'),
  allowOverpayment: bool('Permitir pagamento maior que o restante', true),
  requireOpenCashRegisterForPayments: bool(
    'Exigir caixa aberto para pagamento',
    true,
  ),
  blockCashCloseWithPendingBills: bool(
    'Bloquear fechamento com contas pendentes',
  ),
  requireCloseNoteOnCashDifference: bool('Exigir observação na diferença'),
  allowCashRegisterReopen: bool('Permitir reabrir caixa', true),
  allowNegativeStock: bool('Permitir estoque negativo'),
  blockSaleWithoutStock: bool('Bloquear venda sem estoque'),
  autoMarkProductUnavailableWithoutStock: bool(
    'Marcar produto indisponível automaticamente',
  ),
  lowStockAlertEnabled: bool('Alertar estoque baixo'),
  stockConsumptionTiming: {
    label: 'Momento da baixa do estoque',
    kind: 'enum',
    options: {
      ON_ORDER_SENT: 'ao enviar o pedido',
      ON_ITEM_READY: 'quando o item fica pronto',
      ON_ITEM_DELIVERED: 'quando o item é entregue',
      ON_BILL_CLOSED: 'ao fechar a conta',
    },
  },
  blockBillRequestWithPendingProduction: bool(
    'Bloquear pedir conta com produção pendente',
  ),
  allowNewOrdersAfterBillRequested: bool(
    'Permitir novo pedido após conta solicitada',
  ),
  allowCancelSentOrderBeforePreparation: bool(
    'Permitir cancelar pedido enviado antes do preparo',
  ),
  requireCancelReason: bool('Exigir motivo no cancelamento'),
  lateOrderThresholdMinutes: minutes('Pedido atrasado após', 1, 240),
  criticalOrderThresholdMinutes: minutes('Pedido crítico após', 1, 360),
  allowDirectReadyFromOpen: bool('Marcar pronto sem iniciar preparo'),
  showDeliveredTicketsInKds: bool('Mostrar entregues no KDS'),
  defaultReservationDurationMinutes: minutes(
    'Duração padrão da reserva',
    15,
    480,
  ),
  reservationArrivalToleranceMinutes: minutes('Tolerância de chegada', 0, 240),
  reservationNoShowAfterMinutes: minutes('Sugerir no-show após', 0, 480),
  allowReservationWithoutCustomer: bool('Permitir reserva sem cliente'),
  allowReservationWithoutTable: bool('Permitir reserva sem mesa'),
  blockReservationConflict: bool('Bloquear conflito de reserva'),
  dirtyTableAlertMinutes: minutes('Alerta de mesa suja', 0, 1440),
  occupiedTableAlertMinutes: minutes(
    'Alerta de mesa ocupada há muito tempo',
    0,
    1440,
  ),
  waitingPaymentAlertMinutes: minutes(
    'Alerta de conta aguardando pagamento',
    0,
    1440,
  ),
  autoSetTableDirtyAfterSessionClose: bool('Marcar suja ao fechar sessão'),
  requireCleanBeforeNewSession: bool('Exigir limpeza antes de nova sessão'),
  printKitchenTickets: bool('Imprimir ticket da cozinha'),
  printBarTickets: bool('Imprimir ticket do bar'),
  printCustomerBill: bool('Imprimir conta do cliente'),
  autoPrintKitchenOnOrderSent: bool('Auto-imprimir cozinha ao enviar'),
  autoPrintBarOnOrderSent: bool('Auto-imprimir bar ao enviar'),
  autoPrintTicketCopies: {
    label: 'Vias de cada comanda',
    kind: 'int',
    min: 1,
    max: 5,
  },
  autoPrintCourierCopies: {
    label: 'Vias do entregador',
    kind: 'int',
    min: 0,
    max: 5,
  },
  showTableTimers: bool('Mostrar tempo da mesa'),
  showReservationBadgesOnMap: bool('Mostrar reserva próxima no mapa'),
  showCustomerNameOnOccupiedTable: bool('Mostrar nome do cliente na mesa'),
  floorMapSnapToGrid: bool('Encaixar na grade (editor)'),
  floorMapGridSize: {
    label: 'Tamanho da grade',
    kind: 'int',
    min: 8,
    max: 80,
  },
  enableOperationalAlerts: bool('Ativar alertas operacionais'),
  enableSoundAlerts: bool('Ativar som nos alertas'),
  enableBrowserNotifications: bool('Ativar notificações do navegador'),
  accentColor: { label: 'Cor de destaque', kind: 'color' },
};

export type SettingsValue = boolean | number | string | null;

/** Valida e normaliza um valor pedido; devolve o problema em portugues. */
export function normalizeSettingValue(
  key: string,
  raw: unknown,
): { ok: true; value: SettingsValue } | { ok: false; problem: string } {
  const field = AI_EDITABLE_SETTINGS[key];
  if (!field) {
    return {
      ok: false,
      problem: `A configuração "${key}" não pode ser alterada pela ALI; faça em Configurações.`,
    };
  }
  switch (field.kind) {
    case 'boolean':
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      if (raw === 'true' || raw === 'false') {
        return { ok: true, value: raw === 'true' };
      }
      return { ok: false, problem: `${field.label}: use sim ou não.` };
    case 'int':
    case 'number': {
      const value = typeof raw === 'number' ? raw : Number(raw);
      if (
        !Number.isFinite(value) ||
        (field.kind === 'int' && !Number.isInteger(value)) ||
        value < (field.min ?? -Infinity) ||
        value > (field.max ?? Infinity)
      ) {
        return {
          ok: false,
          problem: `${field.label}: o valor precisa estar entre ${field.min} e ${field.max}${field.unit ? ` ${field.unit}` : ''}${field.kind === 'int' ? ', sem casas decimais' : ''}.`,
        };
      }
      return { ok: true, value };
    }
    case 'enum':
      if (typeof raw === 'string' && field.options && raw in field.options) {
        return { ok: true, value: raw };
      }
      return {
        ok: false,
        problem: `${field.label}: escolha ${Object.values(field.options ?? {}).join(', ')}.`,
      };
    case 'color':
      if (raw === null) return { ok: true, value: null };
      if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw)) {
        return { ok: true, value: raw.toLowerCase() };
      }
      return {
        ok: false,
        problem: `${field.label}: use uma cor no formato #rrggbb.`,
      };
  }
}

/** Como o card mostra um valor: "sim", "12 %", "ao fechar a conta". */
export function displaySettingValue(key: string, value: unknown): string {
  const field = AI_EDITABLE_SETTINGS[key];
  if (value === null || value === undefined) return 'sem valor';
  if (field?.kind === 'boolean') return value ? 'sim' : 'não';
  if (field?.kind === 'enum' && typeof value === 'string') {
    return field.options?.[value] ?? value;
  }
  if (typeof value === 'number') {
    const text = value.toLocaleString('pt-BR');
    return field?.unit ? `${text} ${field.unit}` : text;
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}
