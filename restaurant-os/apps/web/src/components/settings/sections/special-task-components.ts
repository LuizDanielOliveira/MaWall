import {
  AccountTask,
  ArrivalTask,
  AuthenticationTask,
  ColorTask,
  InvoicesTask,
  NotificationsTask,
  PerformanceTask,
  PlanTask,
  ReconciliationTask,
  TeamTask,
  TerminalTask,
} from "./SpecialPanels";

export const SPECIAL_TASK_COMPONENTS = {
  authentication: AuthenticationTask,
  color: ColorTask,
  performance: PerformanceTask,
  notifications: NotificationsTask,
  account: AccountTask,
  terminal: TerminalTask,
  reconciliation: ReconciliationTask,
  invoices: InvoicesTask,
  arrival: ArrivalTask,
  team: TeamTask,
  plan: PlanTask,
};
