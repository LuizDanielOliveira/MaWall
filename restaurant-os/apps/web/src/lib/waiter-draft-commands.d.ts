export interface WaiterDraftCommandState {
  pending: number;
  exclusive: boolean;
}
export function createWaiterDraftCommands(
  onChange?: (state: WaiterDraftCommandState) => void,
): {
  snapshot(): WaiterDraftCommandState;
  run<T>(operation: () => Promise<T>): Promise<T>;
  finish<T>(operation: () => Promise<T>): Promise<T>;
};
export function rememberWaiterProduct(
  current: string[],
  productId: string,
  storage?: Pick<Storage, "setItem">,
): string[];
export function waiterSearchText(value: unknown): string;
