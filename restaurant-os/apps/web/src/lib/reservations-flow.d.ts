export type PeopleTab = "reservations" | "waitlist";

export type PeopleSelectionKind = "reservation" | "waitlist";

export type PeopleDialogKind =
  | "new-reservation"
  | "edit-reservation"
  | "seat-reservation"
  | "new-waitlist"
  | "edit-waitlist"
  | "seat-waitlist";

/**
 * 'authority' = a lista de mesas nao e autoritativa agora.
 * 'table' = nenhuma mesa escolhida (o servidor responderia 400).
 */
export type SeatBlockReason = "authority" | "table";

/** True quando a selecao ainda pertence a aba ativa. */
export function selectionBelongsToTab(
  kind: PeopleSelectionKind,
  tab: PeopleTab,
): boolean;

/** True quando o dialogo aberto ainda pertence a aba ativa. */
export function dialogBelongsToTab(
  kind: PeopleDialogKind,
  tab: PeopleTab,
): boolean;

export function canSubmitSeat(input: {
  selectedTableId: string | null | undefined;
  saving: boolean;
}): boolean;

export function seatBlockReason(input: {
  authorityKnown: boolean;
  selectedTableId: string | null | undefined;
}): SeatBlockReason | null;
