import type { BranchSettings } from "../../lib/api";

export type SettingField = {
  key: keyof BranchSettings;
  label: string;
  description: string;
  type: "toggle" | "number" | "select" | "text";
  min?: number;
  max?: number;
  unit?: string;
  options?: { value: string; label: string }[];
  warning?: string;
};

export type SettingGroupId =
  | "general"
  | "financial"
  | "cash"
  | "stock"
  | "orders"
  | "production"
  | "reservations"
  | "tables"
  | "map"
  | "print"
  | "security";

export type SettingGroup = {
  id: SettingGroupId;
  label: string;
  rows: SettingField[];
};

export const settingGroups: SettingGroup[] = [
  {
    id: "general",
    label: "Geral",
    rows: [
      {
        key: "timezone",
        label: "Fuso horário",
        description: "Usado em reservas, caixa, turnos e relatórios.",
        type: "select",
        options: [
          { value: "America/Sao_Paulo", label: "São Paulo (BRT)" },
          { value: "America/Manaus", label: "Manaus (AMT)" },
          { value: "America/Rio_Branco", label: "Rio Branco (ACT)" },
        ],
      },
      {
        key: "currency",
        label: "Moeda",
        description: "Moeda usada na formatação de valores.",
        type: "select",
        options: [
          { value: "BRL", label: "Real (BRL)" },
          { value: "USD", label: "Dólar (USD)" },
          { value: "EUR", label: "Euro (EUR)" },
        ],
      },
      {
        key: "locale",
        label: "Idioma/locale",
        description: "Formatação de data, número e moeda.",
        type: "select",
        options: [
          { value: "pt-BR", label: "Português (pt-BR)" },
          { value: "en-US", label: "English (en-US)" },
        ],
      },
    ],
  },
  {
    id: "financial",
    label: "Financeiro",
    rows: [
      {
        key: "serviceFeePercent",
        label: "Taxa de serviço padrão",
        description: "Aplicada automaticamente em novas contas. Não altera contas já abertas.",
        type: "number",
        min: 0,
        max: 100,
        unit: "%",
      },
      {
        key: "allowDiscounts",
        label: "Permitir descontos",
        description: "Define se usuários autorizados podem aplicar desconto em contas.",
        type: "toggle",
      },
      {
        key: "defaultDiscountLimitPercent",
        label: "Limite de desconto",
        description: "Acima deste limite, exige permissão especial.",
        type: "number",
        min: 0,
        max: 100,
        unit: "%",
      },
      {
        key: "requireDiscountReason",
        label: "Exigir motivo no desconto",
        description: "Obriga registrar o motivo ao aplicar desconto.",
        type: "toggle",
      },
      {
        key: "allowCourtesy",
        label: "Permitir cortesia",
        description: "Cortesias reduzem ou zeram a cobrança e exigem auditoria.",
        type: "toggle",
        warning: "Ação financeira sensível.",
      },
      {
        key: "requireCourtesyReason",
        label: "Exigir motivo na cortesia",
        description: "Bloqueia o registro até que o operador informe uma justificativa auditável.",
        type: "toggle",
      },
      {
        key: "allowPartialPayments",
        label: "Permitir pagamento parcial",
        description: "Permite registrar pagamentos parciais de uma conta.",
        type: "toggle",
      },
      {
        key: "allowOverpayment",
        label: "Permitir pagamento maior que o restante",
        description: "Aceita valor recebido em dinheiro, credita somente a conta e calcula o troco separadamente.",
        type: "toggle",
      },
    ],
  },
  {
    id: "cash",
    label: "Caixa",
    rows: [
      {
        key: "requireOpenCashRegisterForPayments",
        label: "Exigir caixa aberto para pagamento",
        description: "Sem caixa aberto, o operador não poderá registrar pagamento.",
        type: "toggle",
      },
      {
        key: "blockCashCloseWithPendingBills",
        label: "Bloquear fechamento com contas pendentes",
        description: "Impede fechar o caixa se houver contas em pagamento.",
        type: "toggle",
      },
      {
        key: "requireCloseNoteOnCashDifference",
        label: "Exigir observação na diferença",
        description: "Se a gaveta fechar com diferença, exige justificativa.",
        type: "toggle",
      },
      {
        key: "allowCashRegisterReopen",
        label: "Permitir reabrir caixa",
        description: "Permite reabrir um caixa já fechado (uso administrativo).",
        type: "toggle",
        warning: "Ação administrativa sensível.",
      },
    ],
  },
  {
    id: "stock",
    label: "Estoque",
    rows: [
      {
        key: "allowNegativeStock",
        label: "Permitir estoque negativo",
        description: "Quando ativado, vendas podem baixar o estoque abaixo de zero e gerar alerta.",
        type: "toggle",
      },
      {
        key: "blockSaleWithoutStock",
        label: "Bloquear venda sem estoque",
        description: "Depende de fichas técnicas bem cadastradas. Cuidado ao ativar no início.",
        type: "toggle",
        warning: "Requer fichas técnicas completas.",
      },
      {
        key: "autoMarkProductUnavailableWithoutStock",
        label: "Marcar produto indisponível automaticamente",
        description: "Ao zerar ingrediente crítico, produtos afetados ficam indisponíveis.",
        type: "toggle",
      },
      {
        key: "lowStockAlertEnabled",
        label: "Alertar estoque baixo",
        description: "Mostra alertas quando ingredientes atingem o estoque mínimo.",
        type: "toggle",
      },
      {
        key: "stockConsumptionTiming",
        label: "Momento da baixa do estoque",
        description: "Quando o sistema desconta os ingredientes do estoque.",
        type: "select",
        options: [
          { value: "ON_ORDER_SENT", label: "Ao enviar o pedido" },
          { value: "ON_ITEM_READY", label: "Ao marcar pronto" },
          { value: "ON_ITEM_DELIVERED", label: "Ao entregar (recomendado)" },
          { value: "ON_BILL_CLOSED", label: "Ao fechar a conta" },
        ],
      },
    ],
  },
  {
    id: "orders",
    label: "Pedidos e conta",
    rows: [
      {
        key: "blockBillRequestWithPendingProduction",
        label: "Bloquear pedir conta com produção pendente",
        description: "Evita pedir a conta antes de todos os itens serem entregues.",
        type: "toggle",
      },
      {
        key: "allowNewOrdersAfterBillRequested",
        label: "Permitir novo pedido após conta solicitada",
        description: "Depois da conta solicitada, novos pedidos podem gerar divergência.",
        type: "toggle",
      },
      {
        key: "allowCancelSentOrderBeforePreparation",
        label: "Permitir cancelar pedido enviado antes do preparo",
        description: "Pedido enviado pode ser cancelado se a produção ainda não começou.",
        type: "toggle",
      },
      {
        key: "requireCancelReason",
        label: "Exigir motivo no cancelamento",
        description: "Obriga registrar o motivo ao cancelar um pedido.",
        type: "toggle",
      },
    ],
  },
  {
    id: "production",
    label: "Produção",
    rows: [
      {
        key: "lateOrderThresholdMinutes",
        label: "Pedido atrasado após",
        description: "Tempo para considerar um pedido atrasado na cozinha/bar.",
        type: "number",
        min: 1,
        max: 240,
        unit: "min",
      },
      {
        key: "criticalOrderThresholdMinutes",
        label: "Pedido crítico após",
        description: "Deve ser maior ou igual ao tempo de atraso.",
        type: "number",
        min: 1,
        max: 360,
        unit: "min",
      },
      {
        key: "allowDirectReadyFromOpen",
        label: "Marcar pronto sem iniciar preparo",
        description: "Permite pular a etapa 'em preparo' (útil em casas pequenas).",
        type: "toggle",
      },
      {
        key: "showDeliveredTicketsInKds",
        label: "Mostrar entregues no KDS",
        description: "Mantém tickets já entregues visíveis na tela da cozinha.",
        type: "toggle",
      },
    ],
  },
  {
    id: "reservations",
    label: "Reservas",
    rows: [
      {
        key: "allowReservationWithoutCustomer",
        label: "Permitir reserva sem cliente",
        description: "Quando desativado, toda reserva exige um cliente identificado.",
        type: "toggle",
      },
      {
        key: "defaultReservationDurationMinutes",
        label: "Duração padrão da reserva",
        description: "Usada quando a reserva não informa duração.",
        type: "number",
        min: 15,
        max: 480,
        unit: "min",
      },
      {
        key: "reservationArrivalToleranceMinutes",
        label: "Tolerância de chegada",
        description: "Após este tempo sem chegar, gera alerta de atraso.",
        type: "number",
        min: 0,
        max: 240,
        unit: "min",
      },
      {
        key: "reservationNoShowAfterMinutes",
        label: "Sugerir no-show após",
        description: "Tempo para sugerir marcar a reserva como no-show.",
        type: "number",
        min: 0,
        max: 480,
        unit: "min",
      },
      {
        key: "blockReservationConflict",
        label: "Bloquear conflito de reserva",
        description: "Impede duas reservas na mesma mesa em horários sobrepostos.",
        type: "toggle",
      },
      {
        key: "allowReservationWithoutTable",
        label: "Permitir reserva sem mesa",
        description: "Permite registrar reserva sem definir a mesa no ato.",
        type: "toggle",
      },
    ],
  },
  {
    id: "tables",
    label: "Mesas",
    rows: [
      {
        key: "requireCleanBeforeNewSession",
        label: "Exigir limpeza antes de nova sessão",
        description: "Mesa suja não pode abrir novo atendimento.",
        type: "toggle",
      },
      {
        key: "autoSetTableDirtyAfterSessionClose",
        label: "Marcar suja ao fechar sessão",
        description: "Ao fechar o atendimento, a mesa fica como suja automaticamente.",
        type: "toggle",
      },
      {
        key: "occupiedTableAlertMinutes",
        label: "Alerta de mesa ocupada há muito tempo",
        description: "Destaca mesas ocupadas além deste tempo.",
        type: "number",
        min: 0,
        max: 1440,
        unit: "min",
      },
      {
        key: "waitingPaymentAlertMinutes",
        label: "Alerta de conta aguardando pagamento",
        description: "Destaca contas em pagamento há mais que este tempo.",
        type: "number",
        min: 0,
        max: 1440,
        unit: "min",
      },
      {
        key: "dirtyTableAlertMinutes",
        label: "Alerta de mesa suja",
        description: "Destaca mesas sujas há mais que este tempo.",
        type: "number",
        min: 0,
        max: 1440,
        unit: "min",
      },
    ],
  },
  {
    id: "map",
    label: "Mapa do salão",
    rows: [
      {
        key: "showTableTimers",
        label: "Mostrar tempo da mesa",
        description: "Exibe o tempo de permanência nas mesas ocupadas.",
        type: "toggle",
      },
      {
        key: "showReservationBadgesOnMap",
        label: "Mostrar reserva próxima no mapa",
        description: "Indica de forma discreta mesas com reserva próxima.",
        type: "toggle",
      },
      {
        key: "showCustomerNameOnOccupiedTable",
        label: "Mostrar nome do cliente na mesa",
        description: "Pode poluir o mapa e expor dados pessoais.",
        type: "toggle",
        warning: "Privacidade: avalie antes de ativar.",
      },
      {
        key: "floorMapSnapToGrid",
        label: "Encaixar na grade (editor)",
        description: "No editor do mapa, alinha objetos à grade.",
        type: "toggle",
      },
      {
        key: "floorMapGridSize",
        label: "Tamanho da grade",
        description: "Espaçamento da grade do editor do mapa.",
        type: "number",
        min: 8,
        max: 80,
        unit: "px",
      },
    ],
  },
  {
    id: "print",
    label: "Impressão",
    rows: [
      {
        key: "printKitchenTickets",
        label: "Imprimir ticket da cozinha",
        description: "Habilita a ação de impressão nos tickets da cozinha.",
        type: "toggle",
      },
      {
        key: "printBarTickets",
        label: "Imprimir ticket do bar",
        description: "Habilita a ação de impressão nos tickets do bar.",
        type: "toggle",
      },
      {
        key: "printCustomerBill",
        label: "Imprimir conta do cliente",
        description: "Habilita pré-conta, conta final e recibos na Central de Conta.",
        type: "toggle",
      },
      {
        key: "autoPrintKitchenOnOrderSent",
        label: "Auto-imprimir cozinha ao enviar",
        description: "Envia o ticket à cozinha automaticamente ao enviar o pedido.",
        type: "toggle",
      },
      {
        key: "autoPrintBarOnOrderSent",
        label: "Auto-imprimir bar ao enviar",
        description: "Abre automaticamente o documento do bar quando um novo ticket é enviado.",
        type: "toggle",
      },
    ],
  },
  {
    id: "security",
    label: "Segurança e alertas",
    rows: [
      {
        key: "enableOperationalAlerts",
        label: "Ativar alertas operacionais",
        description: "Mostra alertas de atraso, mesa parada, conta aguardando, etc.",
        type: "toggle",
      },
      {
        key: "enableSoundAlerts",
        label: "Ativar som nos alertas",
        description: "Toca um aviso sonoro quando entra um novo alerta. Ative com cuidado no salão.",
        type: "toggle",
      },
      {
        key: "enableBrowserNotifications",
        label: "Ativar notificações do navegador",
        description: "Mostra uma notificação do sistema ao entrar um novo alerta (o navegador pedirá permissão).",
        type: "toggle",
      },
      {
        key: "requireStrongPassword",
        label: "Exigir senha forte",
        description: "Ao criar usuário ou redefinir senha, exige mín. 8 com maiúscula, minúscula e número.",
        type: "toggle",
      },
      {
        key: "sessionTimeoutMinutes",
        label: "Tempo de sessão",
        description: "Desconecta automaticamente após este tempo de inatividade. 0 = sem expiração.",
        type: "number",
        min: 0,
        max: 1440,
        unit: "min",
      },
    ],
  },
];
