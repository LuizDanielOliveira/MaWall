import type { RestaurantTable } from "./api";

export type TableInspectorState =
  | "dirty"
  | "blocked"
  | "free"
  | "paid"
  | "partial"
  | "draft"
  | "payment"
  | "no-order"
  | "sent";

export type TableInspectorActionKind =
  | "finish-cleaning"
  | "unblock"
  | "open-and-order"
  | "finish-and-release"
  | "receive-remaining"
  | "review-draft"
  | "start-payment"
  | "add-first-order"
  | "add-order";

export type TableInspectorAction = Readonly<{
  kind: TableInspectorActionKind;
  /** Chave i18n completa do rotulo. A tela traduz; este modulo nunca traduz. */
  labelKey: string;
  requiredPermissions: readonly string[];
  /** Unidades em rascunho, so em `review-draft`. */
  count: number | null;
  /** Centavos restantes, so em `receive-remaining`. */
  amountCents: number | null;
  allowed: boolean;
  /** A primeira permissao AUSENTE, ou `null` quando a acao e permitida. */
  missingPermission: string | null;
}>;

export type TableInspectorResolution = Readonly<{
  state: TableInspectorState;
  action: TableInspectorAction;
}>;

export type TableInspectorImpact = Readonly<{
  partySize: number;
  orders: number;
  draftUnits: number;
  /** `false` quando o perfil nao tem `bill.view` e o servidor omite a conta. */
  billKnown: boolean;
  billCents: number;
  paidCents: number;
  remainingCents: number;
}>;

export type TableMoveUndoSnapshot = Readonly<{
  sessionId: string;
  fromTableId: string;
  billKnown: boolean;
  billCents: number;
  paidCents: number;
}>;

export const TABLE_INSPECTOR_STATES: readonly TableInspectorState[];
export const INSPECTOR_ACTION_KEY_PREFIX: string;

export function openSessionOfTable(
  table: RestaurantTable | null | undefined,
): NonNullable<RestaurantTable["sessions"]>[number] | null;

export function tableDraftUnits(
  table: RestaurantTable | null | undefined,
): number;

export function tableHasLiveProduction(
  table: RestaurantTable | null | undefined,
): boolean;

export function tableInspectorImpact(
  table: RestaurantTable | null | undefined,
): TableInspectorImpact;

export function resolveTableInspectorAction(
  table: RestaurantTable,
  granted?: (permission: string) => boolean,
): TableInspectorResolution;

export function tableMoveTargets(
  tables: readonly RestaurantTable[] | null | undefined,
  sourceTableId: string | null,
): RestaurantTable[];

export function tableMergeTargets(
  tables: readonly RestaurantTable[] | null | undefined,
  sourceTableId: string | null,
): RestaurantTable[];

export function tableCanBeMergedAway(
  table: RestaurantTable | null | undefined,
): boolean;

export function undoStillReversible(
  snapshot: TableMoveUndoSnapshot | null,
  table: RestaurantTable | null | undefined,
): boolean;

export function undoSnapshotOf(
  table: RestaurantTable | null | undefined,
  fromTableId: string,
): TableMoveUndoSnapshot | null;
