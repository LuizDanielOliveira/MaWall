import { captureOnda3PreflightSnapshot } from '../src/testing/onda3-preflight-snapshot';

/**
 * globalSetup da suite de banco: roda depois de `prisma migrate deploy` e antes
 * do PRIMEIRO arquivo de teste, quando o banco descartavel ainda nao tem nenhuma
 * fixture. Ver `src/testing/onda3-preflight-snapshot.ts` para o porque.
 */
export default async function onda3PreflightGlobalSetup(): Promise<void> {
  await captureOnda3PreflightSnapshot();
}
