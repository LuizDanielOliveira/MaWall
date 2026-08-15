import {
  runOnda3SchemaPreflight,
  type Onda3SchemaPreflightResult,
} from '../database/onda3-schema-preflight';

export const ONDA3_PREFLIGHT_SNAPSHOT_ENV = 'ONDA3_PREFLIGHT_SNAPSHOT';

/**
 * FOTO do preflight estrito, tirada UMA vez, antes do primeiro arquivo de teste.
 *
 * O QUE ACONTECEU. `runOnda3SchemaPreflight` responde a DUAS perguntas no mesmo
 * resultado:
 *   (1) as migrations e os seeds produziram o schema/catalogo esperado — isso e
 *       determinista, so depende do que foi migrado;
 *   (2) existe, AGORA, algum tenant sem assinatura corrente — isso e dado vivo,
 *       e muda a cada linha que qualquer processo grava no banco.
 *
 * A suite de integracao inteira (71 arquivos) divide UM banco descartavel, e
 * varias fixtures criam tenants direto por `prisma.tenant.create`, sem a
 * assinatura de trial que o provisionamento real cria na mesma transacao.
 * Enquanto essas fixtures vivem, a pergunta (2) responde "1 violacao" — e a
 * resposta que um `it()` recebe passa a depender de QUAL arquivo o sequenciador
 * do Jest colocou antes dele.
 *
 * E o sequenciador nao e estavel: com cache de tempos quente ele ordena do mais
 * lento para o mais rapido; com cache FRIO (maquina de CI, checkout novo, TEMP
 * limpo) ele ordena por TAMANHO DE ARQUIVO. Medido em 15/08/2026: com cache
 * quente `refund-delivery-cas` roda em 3o lugar e passa; com cache frio roda em
 * 15o, depois de `commercial/onda3-database-invariants` — que deixa um tenant
 * sem assinatura para tras — e reprova com
 * `findings: [{ edge: 'data.tenant.current-subscription', violations: 1 }]`.
 * Mesmo commit, mesmo banco, veredito por sorteio.
 *
 * O CONSERTO NAO AFROUXA NADA. A foto e tirada no `globalSetup`, logo depois de
 * `prisma migrate deploy` e antes de qualquer fixture existir: exatamente o
 * estado que um deploy de producao encontra ao rodar `db:preflight:onda3:strict`.
 * A exigencia continua sendo `ready: true` com `findings: []`, incluindo a
 * aresta de dados. O que muda e o momento da medicao e o volume do fracasso: um
 * schema quebrado agora derruba o RUN INTEIRO no setup, com os findings
 * impressos, em vez de pintar de vermelho um arquivo sorteado.
 */
export async function captureOnda3PreflightSnapshot(
  environment: NodeJS.ProcessEnv = process.env,
  inspect: (
    configuredUrl: string,
  ) => Promise<Onda3SchemaPreflightResult> = runOnda3SchemaPreflight,
): Promise<Onda3SchemaPreflightResult> {
  const databaseUrl = environment.DATABASE_URL;
  const disposableDb = environment.TEST_DATABASE_NAME;
  if (
    !databaseUrl ||
    !disposableDb ||
    !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
  ) {
    throw new Error(
      'Onda 3 preflight snapshot requires the disposable test database context (DATABASE_URL + TEST_DATABASE_NAME).',
    );
  }

  const result = await inspect(databaseUrl);
  if (!result.ready) {
    // Falha ALTA: o run inteiro para aqui, e a mensagem ja carrega a aresta.
    throw new Error(
      `Onda 3 strict preflight refused the freshly migrated test database: ${JSON.stringify(
        result,
      )}`,
    );
  }

  environment[ONDA3_PREFLIGHT_SNAPSHOT_ENV] = JSON.stringify(result);
  return result;
}

/** Le a foto capturada pelo globalSetup. Ausencia e erro, nunca skip. */
export function onda3PreflightSnapshot(
  environment: NodeJS.ProcessEnv = process.env,
): Onda3SchemaPreflightResult {
  const raw = environment[ONDA3_PREFLIGHT_SNAPSHOT_ENV];
  if (!raw) {
    throw new Error(
      'Onda 3 preflight snapshot is missing. Run this spec through the database suite (pnpm --filter api test:integration), whose globalSetup captures it right after prisma migrate deploy.',
    );
  }
  return JSON.parse(raw) as Onda3SchemaPreflightResult;
}
