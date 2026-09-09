import { envSchema } from './env.schema';

/**
 * PREFLIGHT DO AMBIENTE DE HOMOLOGACAO — a prova de que ele NAO e producao.
 *
 * ============================================================================
 * POR QUE ESTE ARQUIVO EXISTE
 * ============================================================================
 * A homologacao do iFood nao pode rodar contra producao: `IFOOD_ENABLED` e
 * `INTEGRATION_WRITES_ENABLED` estao em BETA_BLOCKED_CONDITIONAL_CAPABILITIES
 * com o codigo `INT_01_NOT_CERTIFIED` (release-capabilities.ts:178-179), entao
 * em `NODE_ENV=production` as duas resolvem `false` e nao existe poller. O
 * wizard do Portal geraria pedidos de teste e nao teria com quem falar.
 *
 * A saida e um servico separado com `NODE_ENV` != production. Mas o
 * `startCommand` da API roda `deploy:preflight:api`, e esse preflight REPROVA
 * qualquer `NODE_ENV` != production (production-deploy-preflight.ts:54). Logo o
 * servico de homologacao precisa PULAR o preflight de producao.
 *
 * Um servico que pula o preflight de producao e exatamente o tipo de coisa que
 * um dia recebe a `DATABASE_URL` errada num copiar-e-colar de madrugada. Este
 * arquivo e o preco de pular aquele: em vez de provar "isto e producao", ele
 * prova o INVERSO, e recusa o boot quando a prova falha.
 *
 * ============================================================================
 * O QUE ELE PROVA, E POR QUE CADA PROVA
 * ============================================================================
 * Nenhuma destas checagens e opiniao: cada uma fecha um caminho pelo qual este
 * servico causaria dano real com dado real.
 *
 * 1. INTENCAO EXPLICITA (`HOMOLOGATION_SANDBOX=true`). Ninguem chega aqui
 *    copiando o env de producao: a variavel nao existe la. E o unico jeito de
 *    ligar este perfil e escreve-la a mao.
 *
 * 2. NAO E PRODUCAO (`NODE_ENV`). Redundante de proposito com a #1: se um dia
 *    alguem exportar `HOMOLOGATION_SANDBOX=true` no servico errado, esta linha
 *    ainda segura.
 *
 * 3. O BANCO NAO E O DE PRODUCAO (nome com marca de sandbox). Este e o dano
 *    caro: pedido de TESTE do iFood gravado no banco da loja real, misturado
 *    com dinheiro de verdade, comanda de verdade e estoque de verdade. O banco
 *    de homologacao e criado por nos e nomeado com `homolog`/`sandbox`; a
 *    `DATABASE_URL` de producao nao carrega essas marcas, entao colar a de
 *    producao aqui NAO BOOTA. E uma marca positiva, nao uma lista negra: uma
 *    lista de hosts proibidos envelhece e falha aberta.
 *
 * 4. DINHEIRO REAL DESLIGADO. `PUBLIC_PIX_ONLINE` e `PUBLIC_CARD_ONLINE` sao o
 *    trilho do Mercado Pago; credencial de producao TRANSACIONA (nao ha portao
 *    de sandbox nesse trilho). Um ambiente de ensaio nunca pode cobrar ninguem.
 *
 * 5. E-MAIL E CADASTRO PUBLICO DESLIGADOS. Um sandbox com `MAIL_ENABLED=true`
 *    manda e-mail de verdade para endereco de verdade; com
 *    `SELF_SIGNUP_ENABLED=true` ele aceita cadastro de estranho.
 *
 * 6. O QUE O ENSAIO PRECISA ESTAR LIGADO. Sem `IFOOD_ENABLED`,
 *    `INTEGRATION_WRITES_ENABLED` e `INTEGRATION_SYNC_ENABLED` este servico nao
 *    tem razao de existir — e a etapa 1 do wizard (conectividade = polling)
 *    falharia depois de o dono ja ter gasto a tentativa. O wizard permite UMA
 *    tentativa por app a cada 4 horas: reprovar no boot e barato, reprovar no
 *    wizard custa quatro horas.
 *
 * 7. O AGENDADOR ARMADO. `BACKGROUND_JOBS_MODE=queue` com papel que inclui o
 *    scheduler: `inline` NAO arma o poller (docs/ifood-homologacao-runbook.md
 *    §1), e sem poller nao ha leitura de evento.
 */

export interface HomologationDeployIssue {
  code: string;
  name: string;
}

export interface HomologationDeployPreflightResult {
  ok: boolean;
  issues: HomologationDeployIssue[];
}

/**
 * O nome do banco precisa carregar uma destas marcas. E deliberadamente uma
 * lista POSITIVA: uma lista de hosts proibidos falha ABERTA quando producao
 * ganha um host novo, e falhar aberta aqui significa gravar pedido de teste no
 * banco da loja.
 */
const SANDBOX_DATABASE_MARKERS = ['homolog', 'sandbox', 'staging'] as const;

/** Papeis de background job que armam o scheduler de integracao. */
const SCHEDULER_ROLES = new Set(['all', 'api']);

export function checkHomologationDeploy(
  environment: Record<string, unknown>,
): HomologationDeployPreflightResult {
  const issues: HomologationDeployIssue[] = [];

  // 1 e 2 — intencao explicita, e a prova de que nao e producao.
  if (text(environment.HOMOLOGATION_SANDBOX) !== 'true') {
    addIssue(issues, 'HOMOLOGATION_SANDBOX_REQUIRED', 'HOMOLOGATION_SANDBOX');
  }
  if (environment.NODE_ENV === 'production') {
    addIssue(issues, 'HOMOLOGATION_NODE_ENV_IS_PRODUCTION', 'NODE_ENV');
  }

  // 3 — o banco. Sem URL legivel nao ha como provar nada: recusa.
  const databaseName = databaseNameOf(text(environment.DATABASE_URL));
  if (databaseName === null) {
    addIssue(issues, 'HOMOLOGATION_DATABASE_URL_UNREADABLE', 'DATABASE_URL');
  } else if (
    !SANDBOX_DATABASE_MARKERS.some((marca) => databaseName.includes(marca))
  ) {
    addIssue(issues, 'HOMOLOGATION_DATABASE_NOT_SANDBOX', 'DATABASE_URL');
  }

  // 4 — dinheiro real.
  for (const name of ['PUBLIC_PIX_ONLINE', 'PUBLIC_CARD_ONLINE'] as const) {
    if (text(environment[name]) === 'true') {
      addIssue(issues, 'HOMOLOGATION_REAL_PAYMENTS_FORBIDDEN', name);
    }
  }

  // 5 — alcance externo.
  for (const name of ['MAIL_ENABLED', 'SELF_SIGNUP_ENABLED'] as const) {
    if (text(environment[name]) === 'true') {
      addIssue(issues, 'HOMOLOGATION_EXTERNAL_REACH_FORBIDDEN', name);
    }
  }

  // 6 — o que o ensaio exige ligado.
  for (const name of ['IFOOD_ENABLED', 'INTEGRATION_WRITES_ENABLED'] as const) {
    if (text(environment[name]) !== 'true') {
      addIssue(issues, 'HOMOLOGATION_IFOOD_DISABLED', name);
    }
  }
  const sync = text(environment.INTEGRATION_SYNC_ENABLED);
  if (sync !== 'true' && sync !== 'auto') {
    addIssue(issues, 'HOMOLOGATION_SYNC_DISABLED', 'INTEGRATION_SYNC_ENABLED');
  }

  // 7 — o agendador. `inline` nao arma o poller.
  if (text(environment.BACKGROUND_JOBS_MODE) !== 'queue') {
    addIssue(
      issues,
      'HOMOLOGATION_SCHEDULER_NOT_ARMED',
      'BACKGROUND_JOBS_MODE',
    );
  }
  if (!SCHEDULER_ROLES.has(text(environment.BACKGROUND_JOBS_ROLE))) {
    addIssue(
      issues,
      'HOMOLOGATION_SCHEDULER_NOT_ARMED',
      'BACKGROUND_JOBS_ROLE',
    );
  }

  // O schema continua valendo: um env que nao passa nele nao sobe em lugar
  // nenhum. Rodado por ultimo para que os motivos acima aparecam primeiro.
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      addIssue(
        issues,
        'HOMOLOGATION_ENV_SCHEMA_INVALID',
        String(issue.path[0] ?? 'ENV'),
      );
    }
  }

  return { ok: issues.length === 0, issues };
}

/**
 * O nome do banco e o ULTIMO segmento do caminho da URL. Extraido sem `new URL`
 * porque uma senha com caractere especial derruba o parser e a excecao viraria
 * um boot que passa por engano — aqui, falha de leitura e recusa (codigo
 * `HOMOLOGATION_DATABASE_URL_UNREADABLE`), nunca permissao.
 */
function databaseNameOf(url: string): string | null {
  if (!url) return null;
  const semQuery = url.split('?')[0] ?? '';
  // O nome vive DEPOIS da autoridade. Procurar a ultima barra sem pular o
  // `://` faz `postgresql://host:5432` (sem banco nenhum) devolver `host:5432`
  // como se fosse o nome — e um host que por acaso contivesse `staging` viraria
  // permissao. O corte comeca no fim do esquema.
  const esquema = semQuery.indexOf('://');
  const depois = esquema < 0 ? semQuery : semQuery.slice(esquema + 3);
  const barra = depois.indexOf('/');
  if (barra < 0) return null;
  const nome = depois.slice(barra + 1).toLowerCase();
  return nome.length > 0 && !nome.includes('/') ? nome : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function addIssue(
  issues: HomologationDeployIssue[],
  code: string,
  name: string,
) {
  if (issues.some((issue) => issue.code === code && issue.name === name))
    return;
  issues.push({ code, name });
}

export function homologationDeployPreflightCli(
  environment: Record<string, unknown> = process.env,
  write: (line: string) => void = (line) => console.log(line),
): 0 | 1 {
  try {
    const preflight = checkHomologationDeploy(environment);
    if (preflight.ok) {
      write(
        JSON.stringify({
          code: 'HOMOLOGATION_DEPLOY_PREFLIGHT_OK',
          name: 'homologacao',
        }),
      );
      return 0;
    }
    for (const issue of preflight.issues) write(JSON.stringify(issue));
    return 1;
  } catch {
    write(
      JSON.stringify({
        code: 'HOMOLOGATION_DEPLOY_PREFLIGHT_INTERNAL_ERROR',
        name: 'PREFLIGHT',
      }),
    );
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = homologationDeployPreflightCli();
}
