/**
 * AS FOLHAS CHEGAM POR PEDACO PROPRIO. Elas nao cabem no orcamento do pacote
 * de entrada, mas o primeiro toque nao pode esperar rede: os quatro pedacos
 * sao pedidos assim que o app fica ocioso, bem antes de alguem tocar. Cada
 * funcao devolve sempre a mesma promessa.
 */
type Loaded<T> = Promise<{ default: T }>;

function once<T>(load: () => Loaded<T>): () => Loaded<T> {
  let pending: Loaded<T> | null = null;
  return () => {
    pending ??= load().catch((error: unknown) => {
      // Falhou (sem rede): a proxima tentativa pede de novo.
      pending = null;
      throw error;
    });
    return pending;
  };
}

export const sheetLoaders = {
  stores: once(() =>
    import("../screens/lojas/StoresSheet").then((module) => ({ default: module.StoresSheet })),
  ),
  bell: once(() => import("./BellSheet").then((module) => ({ default: module.BellSheet }))),
  account: once(() =>
    import("./AccountSheet").then((module) => ({ default: module.AccountSheet })),
  ),
  notice: once(() =>
    import("../screens/agora/NoticeSheet").then((module) => ({ default: module.NoticeSheet })),
  ),
};

export function preloadSheets() {
  if (typeof window === "undefined") return;
  const run = () => {
    for (const load of Object.values(sheetLoaders)) void load().catch(() => undefined);
  };
  const idle = (
    window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (idle) idle(run, { timeout: 1_500 });
  else window.setTimeout(run, 400);
}
