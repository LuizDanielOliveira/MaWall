/**
 * Gate de alvo dos scripts DESTRUTIVOS (reset e seeds que apagam).
 *
 * Nasceu extraido de prisma/reset-operational-data.ts SEM mudanca de
 * comportamento, para que o julgamento de host pudesse ser testado por unidade.
 * O achado do refutador: o gate existia, mas nenhum teste provava que ele
 * julgava o host EFETIVO — `pg-connection-string` deixa `?host=` sobrescrever o
 * hostname da URL, entao julgar `url.hostname` aprovaria
 * `postgresql://app@localhost/db?host=producao`, que conecta na producao.
 *
 * Depois virou o gate da familia: host efetivo + alvo explicito de
 * tenant/filial + dry-run por padrao. Ele mora aqui, e nao dentro de cada
 * script, porque tres copias do mesmo julgamento sao tres oportunidades de uma
 * delas envelhecer sozinha — foi exatamente assim que `seed-delivery.ts` ficou
 * com `branch.findFirst()` e zero gate enquanto o vizinho era endurecido.
 *
 * QUEM PASSA POR AQUI, HOJE (6 de 7 scripts de `prisma/`):
 * `reset-operational-data`, `seed`, `seed-delivery`, `cleanup-stale-operational`,
 * `recompute-closed-registers` e `seed-documents-permissions`. Os dois ultimos
 * entraram depois: a primeira rodada de endurecimento fechou 4 e declarou a
 * familia coberta, enquanto `recompute-closed-registers` continuava reescrevendo
 * `expectedCashCents`/`differenceCents` de TODO caixa fechado do banco e
 * `seed-documents-permissions` devolvia permissao de impressao a TODO cargo de
 * TODO tenant. "Fechei a familia" contando so os vizinhos que eu tinha aberto e
 * o modo de falha desta camada; a lista acima existe para a proxima contagem ser
 * conferivel.
 *
 * A EXCECAO CONHECIDA: `prisma/seed-floor-demo.ts` tem a copia PROPRIA deste
 * julgamento (`resolveFloorDemoPlan`) — gate equivalente, codigo duplicado.
 * Nao foi unificado porque a API dele esta cravada em
 * `src/database/financial-cascade.integration.spec.ts`, que exige Postgres e nao
 * roda nesta maquina; unificar as cegas trocaria uma duplicacao por uma
 * regressao nao verificavel.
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

/** A porta que o driver realmente usa; mesma armadilha do `?host=`. */
export function effectiveResetPort(databaseUrl: string): string {
  const parsed = new URL(databaseUrl);
  return parsed.searchParams.get('port') ?? parsed.port ?? '';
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

/* ------------------------------------------------------------------ *
 * PLANO DE EXECUCAO DOS SCRIPTS DESTRUTIVOS
 * ------------------------------------------------------------------ */

export class DestructiveScriptGateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DestructiveScriptGateError';
  }
}

/**
 * `tenant-branch` e o escopo padrao. `tenant` existe para os dados que NAO tem
 * filial no schema — cargos, por exemplo, sao `@@unique([tenantId, key])` e
 * nada mais: exigir `--branch` ali seria pedir uma confirmacao que o script nao
 * pode honrar, e o log mentiria dizendo "filial=matriz" enquanto escreve em
 * todas. `whole-environment` existe porque um banco descartavel de
 * desenvolvimento precisa mesmo ser zerado inteiro — mas so quando quem digitou
 * AFIRMOU isso.
 */
export type DestructiveScriptScope =
  | 'tenant-branch'
  | 'tenant'
  | 'whole-environment';

/** A flag adicional que declara "quero apagar TODOS os tenants deste banco". */
export const WHOLE_ENVIRONMENT_FLAG = '--whole-environment';

export type DestructiveScriptPlan = {
  scriptName: string;
  /** Host EFETIVO (respeita `?host=`), o mesmo que o driver vai discar. */
  host: string;
  /** Porta EFETIVA (respeita `?port=`); vazia quando a URL nao declara. */
  port: string;
  database: string;
  scope: DestructiveScriptScope;
  /** Vazio somente quando `scope === 'whole-environment'`. */
  tenantSlug: string;
  branchSlug: string;
  /** true somente com `--execute`; sem ela nenhuma escrita acontece. */
  execute: boolean;
};

export type DestructiveScriptPlanInput = {
  /** Aparece no log e nas mensagens de recusa. */
  scriptName: string;
  databaseUrl?: string;
  argv: readonly string[];
  env?: NodeJS.ProcessEnv;
  /**
   * Autoriza o script a ACEITAR `--whole-environment`. Um seed de demonstracao
   * nao tem essa autoridade; o reset de ambiente descartavel tem.
   */
  allowWholeEnvironment?: boolean;
  /**
   * Granularidade minima do alvo. `tenant` so para quem escreve em tabela SEM
   * `branchId` — pedir uma filial que o script nao usa e teatro de seguranca.
   */
  scopeGranularity?: 'tenant-branch' | 'tenant';
};

/**
 * Resolve, ANTES de existir um PrismaClient, contra QUE banco e contra QUE
 * escopo o script vai escrever. Tres exigencias, na ordem em que um acidente
 * acontece:
 *
 *   1. BANCO. Tem de ser local (`LOCAL_RESET_HOSTS`). Host remoto exige
 *      `ALLOW_REMOTE_RESET=RESET_OPERATIONAL_DATA` **e**
 *      `--confirm-db=<nome do banco>` batendo com a propria DATABASE_URL: a
 *      variavel prova intencao, a flag prova que o alvo digitado e o alvo
 *      conectado.
 *   2. ESCOPO. `--tenant=<slug>` e `--branch=<slug>` obrigatorios. Nenhum
 *      script escolhe mais "a primeira filial que aparecer" — num banco
 *      multi-tenant isso apaga a loja de outra pessoa. A unica saida e
 *      `--whole-environment`, que so existe para quem foi autorizado a
 *      oferece-la e que AFIRMA o escopo no log.
 *   3. GATILHO. Dry-run por padrao. Nenhum DELETE roda sem `--execute`.
 */
export function resolveDestructiveScriptPlan(
  input: DestructiveScriptPlanInput,
): DestructiveScriptPlan {
  const raw = input.databaseUrl?.trim();
  if (!raw) {
    throw new DestructiveScriptGateError('DATABASE_URL nao configurado.');
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DestructiveScriptGateError('DATABASE_URL nao e uma URL valida.');
  }

  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new DestructiveScriptGateError(
      'DATABASE_URL precisa usar postgresql:// ou postgres://.',
    );
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) {
    throw new DestructiveScriptGateError(
      'DATABASE_URL precisa nomear um banco.',
    );
  }

  const host = effectiveResetHost(raw);
  const port = effectiveResetPort(raw);
  const env = input.env ?? process.env;

  if (!LOCAL_RESET_HOSTS.has(host)) {
    if (env.ALLOW_REMOTE_RESET !== ALLOW_REMOTE_RESET_TOKEN) {
      throw new DestructiveScriptGateError(
        `${input.scriptName} bloqueado: ${host} nao e um banco local. ` +
          `Defina ALLOW_REMOTE_RESET=${ALLOW_REMOTE_RESET_TOKEN} se tiver certeza absoluta.`,
      );
    }
    if (flagValue(input.argv, '--confirm-db') !== database) {
      throw new DestructiveScriptGateError(
        `${input.scriptName} bloqueado: banco remoto exige --confirm-db=${database} ` +
          'para provar que o alvo digitado e o alvo conectado.',
      );
    }
  }

  const wantsWholeEnvironment = input.argv.includes(WHOLE_ENVIRONMENT_FLAG);
  if (wantsWholeEnvironment && !input.allowWholeEnvironment) {
    throw new DestructiveScriptGateError(
      `${input.scriptName} nao aceita ${WHOLE_ENVIRONMENT_FLAG}: este script escreve ` +
        'sempre dentro de um tenant e uma filial nomeados.',
    );
  }

  const tenantSlug = flagValue(input.argv, '--tenant');
  const branchSlug = flagValue(input.argv, '--branch');
  const granularity = input.scopeGranularity ?? 'tenant-branch';

  if (!wantsWholeEnvironment) {
    if (!tenantSlug) {
      throw new DestructiveScriptGateError(
        `${input.scriptName} exige --tenant=<slug>. Nenhum script destrutivo escolhe ` +
          '"a primeira filial" — num banco multi-tenant isso apaga a loja de outra pessoa.' +
          (input.allowWholeEnvironment
            ? ` Para zerar o ambiente inteiro, declare ${WHOLE_ENVIRONMENT_FLAG}.`
            : ''),
      );
    }
    if (granularity === 'tenant-branch' && !branchSlug) {
      throw new DestructiveScriptGateError(
        `${input.scriptName} exige --branch=<slug>.` +
          (input.allowWholeEnvironment
            ? ` Para zerar o ambiente inteiro, declare ${WHOLE_ENVIRONMENT_FLAG}.`
            : ''),
      );
    }
  }

  const scope: DestructiveScriptScope = wantsWholeEnvironment
    ? 'whole-environment'
    : granularity;

  return {
    scriptName: input.scriptName,
    host,
    port,
    database,
    scope,
    tenantSlug: wantsWholeEnvironment ? '' : tenantSlug,
    // Um slug de filial digitado para um script que escreve por TENANT nao pode
    // sobreviver no plano: ele apareceria no log como se o alvo fosse aquela
    // filial, que e exatamente a falsa garantia que este gate existe para nao
    // dar.
    branchSlug: scope === 'tenant-branch' ? branchSlug : '',
    execute: input.argv.includes('--execute'),
  };
}

/**
 * Alvo resolvido em uma linha, sem usuario nem senha da connection string.
 *
 * O escopo de ambiente inteiro e AFIRMADO em caixa alta: quem esta lendo o
 * terminal precisa ver, antes do primeiro DELETE, que a linha nao fala de uma
 * filial e sim de todos os tenants do banco.
 */
export function describeDestructivePlan(plan: DestructiveScriptPlan): string {
  const scope =
    plan.scope === 'whole-environment'
      ? 'escopo=AMBIENTE INTEIRO (TODOS os tenants e filiais deste banco)'
      : plan.scope === 'tenant'
        ? `escopo=tenant=${plan.tenantSlug} (TODAS as filiais deste tenant)`
        : `escopo=tenant=${plan.tenantSlug} filial=${plan.branchSlug}`;

  return (
    `[${plan.scriptName}] ${scope} ` +
    `banco=${plan.database}@${plan.host}${plan.port ? `:${plan.port}` : ''} ` +
    `modo=${plan.execute ? 'EXECUTAR' : 'DRY-RUN'}`
  );
}

function flagValue(argv: readonly string[], name: string): string {
  const prefix = `${name}=`;
  const hit = argv.find((argument) => argument.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : '';
}
