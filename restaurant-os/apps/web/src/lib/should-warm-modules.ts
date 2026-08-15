/**
 * Aquecer chunk e cortesia, nao necessidade: em conexao economica (Save-Data)
 * ou 2G, baixar codigo por especulacao disputa banda com o que o usuario de
 * fato pediu. Extraido de OperationalDashboard para ser compartilhado com o
 * aquecimento pre-login da rota destino em App.tsx.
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
