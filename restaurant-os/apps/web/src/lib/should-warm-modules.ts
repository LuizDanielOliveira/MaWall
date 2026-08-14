/**
 * Aquecer chunk é cortesia, não necessidade: em conexão econômica (Save-Data)
 * ou 2G, baixar código por especulação disputa banda com o que o usuário de
 * fato pediu. Extraído de OperationalDashboard para ser compartilhado com o
 * aquecimento pré-login da rota destino em App.tsx.
 */
export function shouldWarmModules(): boolean {
  const connection = (
    navigator as Navigator & {
      connection?: { effectiveType?: string; saveData?: boolean };
    }
  ).connection;
  return (
    !connection?.saveData &&
    connection?.effectiveType !== "slow-2g" &&
    connection?.effectiveType !== "2g"
  );
}
