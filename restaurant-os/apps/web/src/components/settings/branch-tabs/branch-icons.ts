import {
  AlarmClock, BadgePercent, Banknote, BellRing, CalendarClock, CalendarDays,
  ChefHat, CircleCheck, Copy, Gift, Grid2X2, Landmark, LayoutGrid, LogIn, LogOut,
  Map, Package, PackageMinus, Percent, Printer, ReceiptText, RotateCcw,
  Shield, ShieldCheck, Sparkles, Table2, Timer, Wallet, XCircle,
  type LucideIcon,
} from "lucide-react";
import type { BranchGroupId } from "./branch-model";

export const BRANCH_ICONS: Record<BranchGroupId, LucideIcon> = {
  financial: Banknote, cash: Landmark, stock: Package, orders: ReceiptText,
  production: ChefHat, reservations: CalendarDays, tables: Table2,
  map: Map, print: Printer, security: Shield,
};
const TASK_ICONS: Record<string, LucideIcon> = {
  service: Percent, discounts: BadgePercent, courtesy: Gift, payments: Wallet,
  opening: LogIn, closing: LogOut, reopening: RotateCcw,
  availability: Package, alerts: BellRing, consumption: PackageMinus,
  bill: ReceiptText, cancellation: XCircle, deadlines: AlarmClock,
  ready: BellRing, flow: ChefHat,
  identification: CalendarDays, timing: CalendarClock, conflicts: CircleCheck,
  turnover: Sparkles, timers: Timer, visibility: LayoutGrid, grid: Grid2X2,
  kitchen: ChefHat, bar: ReceiptText, copies: Copy, access: ShieldCheck,
};
export function branchTaskIcon(group: BranchGroupId, task: string): LucideIcon {
  return TASK_ICONS[task] ?? BRANCH_ICONS[group];
}
