import type {
  Bill,
  KitchenTicket,
  Order,
  RestaurantTable,
  TableSession,
} from '../../lib/api';

export type TableWorkflowStateName =
  | 'NO_TABLE_SELECTED'
  | 'AVAILABLE'
  | 'BLOCKED'
  | 'DIRTY'
  | 'SESSION_OPEN'
  | 'DRAFT_ORDER'
  | 'PRODUCTION_PENDING'
  | 'READY_FOR_BILL'
  | 'BILL_REQUESTED'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'READY_TO_CLOSE_SESSION';

export type TableWorkflowActionId =
  | 'OPEN_SESSION'
  | 'CALL_SERVICE'
  | 'BLOCK_TABLE'
  | 'RELEASE_TABLE'
  | 'CLEAN_TABLE'
  | 'CREATE_ORDER'
  | 'ADD_ITEM'
  | 'SEND_ORDER'
  | 'REQUEST_BILL'
  | 'REGISTER_PAYMENT'
  | 'CLOSE_BILL'
  | 'CLOSE_SESSION'
  | 'CANCEL_EMPTY_SESSION';

export type TableWorkflowActionIcon =
  | 'play'
  | 'users'
  | 'lock'
  | 'unlock'
  | 'clean'
  | 'add'
  | 'send'
  | 'bill'
  | 'payment'
  | 'check'
  | 'close';

export type TableWorkflowAction = {
  id: TableWorkflowActionId;
  label: string;
  icon: TableWorkflowActionIcon;
  enabled: boolean;
  disabledReason?: string;
  variant: 'primary' | 'secondary' | 'danger';
};

export type TableWorkflowState = {
  state: TableWorkflowStateName;
  label: string;
  title: string;
  description: string;
  primaryAction?: TableWorkflowAction;
  secondaryActions: TableWorkflowAction[];
  blockedReasons: string[];
};

export type TableWorkflowInput = {
  table: RestaurantTable | null;
  session: TableSession | null;
  orders: Order[];
  bill: Bill | null;
  productionTickets: KitchenTicket[];
};
