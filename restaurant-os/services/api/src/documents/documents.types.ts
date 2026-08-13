export type DocumentType =
  | 'KITCHEN_TICKET'
  | 'BAR_TICKET'
  | 'CUSTOMER_PRE_BILL'
  | 'CUSTOMER_FINAL_BILL'
  | 'PAYMENT_RECEIPT'
  | 'CASH_REGISTER_SUMMARY'
  | 'DAILY_REPORT'
  | 'PURCHASE_ORDER';

export type DocumentLayout = 'thermal-80mm' | 'a4';

export interface DocumentBranchInfo {
  name: string;
  timezone: string;
  currency: string;
  locale: string;
}

export interface DocumentEnvelope<T = unknown> {
  type: DocumentType;
  title: string;
  issuedAt: string;
  layout: DocumentLayout;
  branch: DocumentBranchInfo;
  data: T;
  footer: string[];
}

export type PrintLogAction =
  'document.previewed' | 'document.printed' | 'document.reprinted';
