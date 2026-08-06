/**
 * Gate de alvo local para o reset operacional destrutivo.
 *
 * Extraido de prisma/reset-operational-data.ts SEM mudanca de comportamento,
 * para que o julgamento de host possa ser testado por unidade. O achado do
 * refutador: o gate existia, mas nenhum teste provava que ele julgava o host
 * EFETIVO — `pg-connection-string` deixa `?host=` sobrescrever o hostname da
 * URL, entao julgar `url.hostname` aprovaria
 * `postgresql://app@localhost/db?host=producao`, que conecta na producao.
 */

export const LOCAL_RESET_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'postgres',
]);

export const ALLOW_REMOTE_RESET_TOKEN = 'RESET_OPERATIONAL_DATA';

/** O host que o driver realmente usa: `?host=` vence o hostname da URL. */
export function effectiveResetHost(databaseUrl: string): string {
  const parsed = new URL(databaseUrl);
  return (parsed.searchParams.get('host') ?? parsed.hostname).toLowerCase();
}

export function assertSafeResetTarget(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const host = effectiveResetHost(databaseUrl);
  const allowRemote = env.ALLOW_REMOTE_RESET === ALLOW_REMOTE_RESET_TOKEN;

  if (!LOCAL_RESET_HOSTS.has(host) && !allowRemote) {
    throw new Error(
      `Reset bloqueado para banco remoto (${host}). Defina ALLOW_REMOTE_RESET=RESET_OPERATIONAL_DATA se tiver certeza absoluta.`,
    );
  }
}
