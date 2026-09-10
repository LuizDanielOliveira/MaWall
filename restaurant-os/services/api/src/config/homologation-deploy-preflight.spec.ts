import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  checkHomologationDeploy,
  homologationDeployPreflightCli,
} from './homologation-deploy-preflight';

/*
 * O AMBIENTE DE HOMOLOGACAO PULA O PREFLIGHT DE PRODUCAO. Este spec e o que
 * torna esse atalho aceitavel: cada caso abaixo e um caminho pelo qual o
 * servico causaria dano com dado real, OU pelo qual o ensaio subiria verde e
 * morreria no meio, e cada um tem de RECUSAR o boot.
 */
describe('homologation deploy preflight', () => {
  const base = {
    NODE_ENV: 'development',
    HOMOLOGATION_SANDBOX: 'true',
    APP_GIT_SHA: '1'.repeat(40),
    DATABASE_URL: 'postgresql://app@db.internal:5432/restaurant_os_homologacao',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
    MFA_ENCRYPTION_KEY_VERSION: '1',
    SECRETS_MASTER_KEY: 'cd'.repeat(32),
    METRICS_TOKEN: 'm'.repeat(32),
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'all',
    BACKGROUND_JOBS_TOPOLOGY: 'lanes',
    BACKGROUND_JOBS_WORKER_LANES: 'all',
    IFOOD_ENABLED: 'true',
    INTEGRATION_WRITES_ENABLED: 'true',
    INTEGRATION_SYNC_ENABLED: 'true',
  };

  const codigos = (env: Record<string, unknown>) =>
    checkHomologationDeploy(env).issues.map((i) => i.code);

  const issuesDe = (env: Record<string, unknown>) =>
    checkHomologationDeploy(env).issues.map((i) => `${i.code}:${i.name}`);

  it('aprova o contrato completo do ensaio', () => {
    const resultado = checkHomologationDeploy(base);
    expect(resultado.issues).toEqual([]);
    expect(resultado.ok).toBe(true);
  });

  it('recusa sem a intencao explicita de sandbox', () => {
    expect(codigos({ ...base, HOMOLOGATION_SANDBOX: undefined })).toContain(
      'HOMOLOGATION_SANDBOX_REQUIRED',
    );
  });

  it('recusa em producao mesmo com a marca de sandbox escrita', () => {
    // A redundancia e o ponto: exportar a variavel no servico errado nao basta.
    expect(codigos({ ...base, NODE_ENV: 'production' })).toContain(
      'HOMOLOGATION_NODE_ENV_IS_PRODUCTION',
    );
  });

  /*
   * O DANO CARO. Pedido de TESTE do iFood gravado no banco da loja real fica
   * misturado com dinheiro, comanda e estoque de verdade. Colar a URL de
   * producao aqui nao pode BOOTAR.
   */
  it('recusa um banco sem marca de sandbox no nome', () => {
    expect(
      codigos({
        ...base,
        DATABASE_URL: 'postgresql://app@db.internal:5432/railway',
      }),
    ).toContain('HOMOLOGATION_DATABASE_NOT_SANDBOX');
  });

  it('aceita as tres marcas de sandbox, e so no nome do banco', () => {
    for (const nome of ['app_homologacao', 'sandbox_db', 'os_staging']) {
      expect(
        codigos({
          ...base,
          DATABASE_URL: `postgresql://app@db.internal:5432/${nome}`,
        }),
      ).not.toContain('HOMOLOGATION_DATABASE_NOT_SANDBOX');
    }
    // A marca no HOST nao vale: producao pode viver num host cujo nome a
    // contenha por acaso, e o que decide qual dado sera escrito e o BANCO.
    expect(
      codigos({
        ...base,
        DATABASE_URL: 'postgresql://app@homologacao.internal:5432/railway',
      }),
    ).toContain('HOMOLOGATION_DATABASE_NOT_SANDBOX');
  });

  it('recusa URL ilegivel em vez de deixar passar', () => {
    // Falha de leitura NUNCA vira permissao.
    for (const url of ['', 'postgresql://db.internal:5432', 'lixo']) {
      expect(codigos({ ...base, DATABASE_URL: url })).toContain(
        'HOMOLOGATION_DATABASE_URL_UNREADABLE',
      );
    }
  });

  it('recusa trilho de dinheiro real ligado', () => {
    // Credencial de producao do Mercado Pago TRANSACIONA: nao ha portao de
    // sandbox nesse trilho, entao um ensaio jamais pode cobrar alguem.
    for (const name of [
      'PUBLIC_PIX_ONLINE',
      'PUBLIC_CARD_ONLINE',
      'BILLING_LIFECYCLE_ENABLED',
    ]) {
      expect(issuesDe({ ...base, [name]: 'true' })).toContain(
        `HOMOLOGATION_REAL_PAYMENTS_FORBIDDEN:${name}`,
      );
    }
    // O segredo do app do Mercado Pago basta para o vinculo OAuth por filial
    // ficar vivo; o token SaaS fatura assinaturas de verdade; o token do
    // PagSeguro e o trilho legado. A presenca ja e recusa.
    for (const name of [
      'MERCADOPAGO_CLIENT_SECRET',
      'MERCADOPAGO_SAAS_ACCESS_TOKEN',
      'PAGSEGURO_TOKEN',
    ]) {
      expect(issuesDe({ ...base, [name]: 'qualquer-coisa' })).toContain(
        `HOMOLOGATION_REAL_PAYMENTS_FORBIDDEN:${name}`,
      );
    }
  });

  it('recusa alcance externo (e-mail, cadastro publico, webhook, fiscal, link exposto)', () => {
    for (const name of [
      'MAIL_ENABLED',
      'SELF_SIGNUP_ENABLED',
      'WEBHOOKS_ENABLED',
      'NUVEM_FISCAL_ENABLED',
      // Fora de producao, com esta flag, o link de redefinir senha volta no
      // corpo da resposta PUBLICA para qualquer e-mail de usuario ativo — e os
      // e-mails do seed estao no repositorio.
      'AUTH_ACTION_LINK_DEV_EXPOSE',
    ]) {
      expect(issuesDe({ ...base, [name]: 'true' })).toContain(
        `HOMOLOGATION_EXTERNAL_REACH_FORBIDDEN:${name}`,
      );
    }
  });

  it('recusa a parede de suporte que so a producao segura sozinha', () => {
    // Em producao IMPERSONATION_ENABLED resolve false por SUP_01; em
    // development o valor cru vale.
    expect(issuesDe({ ...base, IMPERSONATION_ENABLED: 'true' })).toContain(
      'HOMOLOGATION_BLOCKED_CAPABILITY_FORBIDDEN:IMPERSONATION_ENABLED',
    );
  });

  it('recusa IA paga: o teto e a parede de provider so existem em producao', () => {
    expect(issuesDe({ ...base, AI_PROVIDER: 'openai' })).toContain(
      'HOMOLOGATION_PAID_AI_FORBIDDEN:AI_PROVIDER',
    );
    expect(codigos({ ...base, AI_PROVIDER: 'deterministic' })).not.toContain(
      'HOMOLOGATION_PAID_AI_FORBIDDEN',
    );
    for (const name of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) {
      expect(issuesDe({ ...base, [name]: 'sk-qualquer' })).toContain(
        `HOMOLOGATION_PAID_AI_FORBIDDEN:${name}`,
      );
    }
    for (const name of ['AUTOPILOT_ENABLED', 'INITIATIVE_ROLLOUT_ENABLED']) {
      expect(issuesDe({ ...base, [name]: 'true' })).toContain(
        `HOMOLOGATION_PAID_AI_FORBIDDEN:${name}`,
      );
    }
  });

  /*
   * O wizard do Portal da UMA tentativa por app a cada 4 HORAS. Um servico que
   * sobe com o iFood desligado so revela o defeito depois que a tentativa foi
   * gasta. Recusar no boot custa segundos; recusar no wizard custa a janela.
   */
  it('recusa quando o proprio ensaio esta desligado', () => {
    expect(codigos({ ...base, IFOOD_ENABLED: 'false' })).toContain(
      'HOMOLOGATION_IFOOD_DISABLED',
    );
    expect(codigos({ ...base, INTEGRATION_WRITES_ENABLED: 'false' })).toContain(
      'HOMOLOGATION_IFOOD_DISABLED',
    );
    expect(codigos({ ...base, INTEGRATION_SYNC_ENABLED: 'false' })).toContain(
      'HOMOLOGATION_SYNC_DISABLED',
    );
  });

  it('recusa `auto` no sync: o schema aceita, a capacidade e o scheduler nao', () => {
    // `release-capabilities.ts` (integrationWrites) e
    // `background-jobs.service.ts` (isDefinitionEnabled) exigem `=== 'true'`.
    // A primeira versao desta prova aceitava `auto` e o servico subia verde
    // com IFOOD_ENABLED=false e sem poller.
    expect(codigos({ ...base, INTEGRATION_SYNC_ENABLED: 'auto' })).toContain(
      'HOMOLOGATION_SYNC_DISABLED',
    );
  });

  it('recusa agendador que nao arma o poller', () => {
    // `inline` nao arma o scheduler de integracao — sem poller nao ha leitura
    // de evento, e a etapa 1 do wizard (conectividade) reprova.
    expect(codigos({ ...base, BACKGROUND_JOBS_MODE: 'inline' })).toContain(
      'HOMOLOGATION_SCHEDULER_NOT_ARMED',
    );
    expect(codigos({ ...base, BACKGROUND_JOBS_ROLE: 'worker' })).toContain(
      'HOMOLOGATION_SCHEDULER_NOT_ARMED',
    );
  });

  /*
   * Este servico e um processo SO. `runtime-flags.ts`: consumer = role
   * worker|all. Com `api` o scheduler enfileira `integration.sync` a cada
   * segundo e ninguem executa — a fila cresce e `polling_recent` nunca fica
   * READY. A primeira versao aceitava `api` "porque arma o scheduler".
   */
  it('recusa o papel `api`: produtor sem consumidor', () => {
    expect(issuesDe({ ...base, BACKGROUND_JOBS_ROLE: 'api' })).toContain(
      'HOMOLOGATION_POLLER_HAS_NO_CONSUMER:BACKGROUND_JOBS_ROLE',
    );
  });

  /*
   * Em topology=lanes o worker so consome as lanes declaradas
   * (`background-job-topology.ts`), e o poller vive na lane `outbound`
   * (BACKGROUND_JOB_DEFINITIONS). Sem lane o schema ja recusa, mas com o
   * codigo generico; com `critical` so, o schema PASSA e o poller morre de
   * fome. O manifesto exportava `lanes` sem lane nenhuma ate 10/09/2026.
   */
  it('em lanes, exige que a lane do poller seja consumida', () => {
    for (const lanes of ['', 'critical', 'analytics', 'critical,analytics']) {
      expect(
        issuesDe({ ...base, BACKGROUND_JOBS_WORKER_LANES: lanes }),
      ).toContain(
        'HOMOLOGATION_POLLER_HAS_NO_CONSUMER:BACKGROUND_JOBS_WORKER_LANES',
      );
    }
    for (const lanes of [
      'all',
      'outbound',
      'critical,outbound',
      ' Outbound ',
    ]) {
      expect(
        issuesDe({ ...base, BACKGROUND_JOBS_WORKER_LANES: lanes }),
      ).not.toContain(
        'HOMOLOGATION_POLLER_HAS_NO_CONSUMER:BACKGROUND_JOBS_WORKER_LANES',
      );
    }
    // Fora de lanes (legacy) ha uma fila so e a variavel nao se aplica.
    expect(
      codigos({
        ...base,
        BACKGROUND_JOBS_TOPOLOGY: 'legacy',
        BACKGROUND_JOBS_WORKER_LANES: '',
      }),
    ).toEqual([]);
  });

  /*
   * As duas chaves sem as quais o ensaio para NO MEIO, depois de o dono ja ter
   * gasto o que nao volta: o clientSecret copiado do Portal (que nao o mostra
   * de novo) e a tentativa do wizard.
   */
  it('exige a chave mestra do cofre, no formato que o cofre aceita', () => {
    // `EnvMasterKeyProvider.keyFor`: sem chave valida, selar a credencial do
    // iFood responde 503 SECRET_KEY_UNAVAILABLE.
    for (const chave of [undefined, '', 'curta', 'zz'.repeat(32)]) {
      expect(issuesDe({ ...base, SECRETS_MASTER_KEY: chave })).toContain(
        'HOMOLOGATION_SECRETS_KEY_REQUIRED:SECRETS_MASTER_KEY',
      );
    }
    expect(
      codigos({ ...base, SECRETS_MASTER_KEY: 'AB'.repeat(32) }),
    ).not.toContain('HOMOLOGATION_SECRETS_KEY_REQUIRED');
  });

  it('exige a chave do MFA: o step-up de selar credencial e publicar catalogo pede segundo fator cadastrado', () => {
    for (const chave of [undefined, '', 'curta', 'zz'.repeat(32)]) {
      expect(issuesDe({ ...base, MFA_ENCRYPTION_KEY: chave })).toContain(
        'HOMOLOGATION_MFA_KEY_REQUIRED:MFA_ENCRYPTION_KEY',
      );
    }
  });

  it('exige METRICS_TOKEN: fora de producao a observabilidade falha ABERTA sem ele', () => {
    // `observabilityAccessGranted`: token vazio + NODE_ENV != production =
    // acesso liberado a /api/metrics, /api/health/version, /fleet e
    // /operations/outbox. O web faz proxy de /api/*.
    for (const token of [undefined, '', 'x'.repeat(31)]) {
      expect(issuesDe({ ...base, METRICS_TOKEN: token })).toContain(
        'HOMOLOGATION_OBSERVABILITY_TOKEN_REQUIRED:METRICS_TOKEN',
      );
    }
  });

  it('exige segredos de JWT com a regua de producao', () => {
    // O schema so cobra >= 32 caracteres e segredos distintos em producao.
    expect(issuesDe({ ...base, JWT_ACCESS_SECRET: 'x'.repeat(31) })).toContain(
      'HOMOLOGATION_JWT_SECRET_WEAK:JWT_ACCESS_SECRET',
    );
    expect(issuesDe({ ...base, JWT_REFRESH_SECRET: 'y'.repeat(31) })).toContain(
      'HOMOLOGATION_JWT_SECRET_WEAK:JWT_REFRESH_SECRET',
    );
    expect(
      issuesDe({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET }),
    ).toContain('HOMOLOGATION_JWT_SECRET_WEAK:JWT_REFRESH_SECRET');
  });

  it('recusa origem de navegador que o bootstrap recusaria depois do preflight', () => {
    // `browser-origin-policy.ts` lanca para caminho, query, hash ou
    // credencial; o boot morreria sem nomear a variavel.
    for (const invalida of [
      'https://web.up.railway.app/app',
      'https://web.up.railway.app/api',
      'https://web.up.railway.app/?x=1',
      'ftp://web.up.railway.app',
      'web.up.railway.app',
      'https://a.up.railway.app, https://b.up.railway.app/rota',
    ]) {
      expect(issuesDe({ ...base, CORS_ORIGIN: invalida })).toContain(
        'HOMOLOGATION_BROWSER_ORIGIN_INVALID:CORS_ORIGIN',
      );
    }
    for (const valida of [
      'https://web.up.railway.app',
      'https://web.up.railway.app/',
      'http://localhost:5173',
      'https://a.up.railway.app, https://b.up.railway.app',
    ]) {
      expect(codigos({ ...base, CORS_ORIGIN: valida })).not.toContain(
        'HOMOLOGATION_BROWSER_ORIGIN_INVALID',
      );
    }
    expect(
      issuesDe({ ...base, FRONTEND_URL: 'https://web.up.railway.app/login' }),
    ).toContain('HOMOLOGATION_BROWSER_ORIGIN_INVALID:FRONTEND_URL');
  });

  /*
   * O MANIFESTO, COM AS VARIAVEIS DO README, TEM DE PASSAR. O `railway.json`
   * exporta parte do ambiente no proprio comando de start; o resto vem do
   * painel. Este caso le o manifesto real, extrai o que ele exporta, soma o
   * que o README manda escrever no painel, e exige boot aprovado — e exige
   * recusa quando a exportacao das lanes e removida, que foi exatamente o
   * defeito que passou despercebido ate 10/09/2026.
   */
  describe('o manifesto real da Railway', () => {
    const manifesto = JSON.parse(
      readFileSync(
        resolve(
          __dirname,
          '../../../../deploy/railway/api-homologacao/railway.json',
        ),
        'utf8',
      ),
    ) as {
      deploy: { preDeployCommand: string[]; startCommand: string };
    };

    const exportsDe = (comando: string): Record<string, string> => {
      const match = /export ((?:[A-Z_]+=\S+\s*)+?)&&/.exec(comando);
      if (!match) return {};
      return Object.fromEntries(
        match[1]
          .trim()
          .split(/\s+/)
          .map((par) => par.split('=') as [string, string]),
      );
    };

    // O que o README manda escrever no painel (valores de forma, nao reais).
    const painel = {
      HOMOLOGATION_SANDBOX: 'true',
      NODE_ENV: 'development',
      // Sem senha de proposito: o gate `check-fixture-credentials` (e o
      // TruffleHog do CI) recusam URL de banco com senha em arquivo versionado,
      // e o preflight so le host, porta e nome do banco.
      DATABASE_URL:
        'postgresql://postgres@postgres.railway.internal:5432/homologacao',
      REDIS_URL: 'redis://default@redis.railway.internal:6379',
      IFOOD_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
      JWT_ACCESS_SECRET: 'a'.repeat(96),
      JWT_REFRESH_SECRET: 'b'.repeat(96),
      MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
      SECRETS_MASTER_KEY: 'cd'.repeat(32),
      METRICS_TOKEN: 'ef'.repeat(24),
      SUPER_ADMIN_EMAILS: 'admin@demo.com|2026-09-30',
      RAILPACK_NODE_VERSION: '22.23.1',
      PORT: '8080',
      CORS_ORIGIN: 'https://web-homologacao.up.railway.app',
      FRONTEND_URL: 'https://web-homologacao.up.railway.app',
    };

    it.each([
      ['startCommand', manifesto.deploy.startCommand],
      ['preDeployCommand', manifesto.deploy.preDeployCommand[0]],
    ])('%s: exporta e passa', (_nome, comando) => {
      const exportado = exportsDe(comando);
      expect(exportado).toMatchObject({
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'all',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: 'all',
      });
      expect(checkHomologationDeploy({ ...painel, ...exportado })).toEqual({
        ok: true,
        issues: [],
      });
    });

    it('sem a exportacao das lanes, o mesmo manifesto e recusado', () => {
      const exportado = exportsDe(manifesto.deploy.startCommand);
      delete exportado.BACKGROUND_JOBS_WORKER_LANES;
      expect(issuesDe({ ...painel, ...exportado })).toContain(
        'HOMOLOGATION_POLLER_HAS_NO_CONSUMER:BACKGROUND_JOBS_WORKER_LANES',
      );
    });
  });

  it('a CLI devolve 0 no contrato valido e 1 com qualquer recusa', () => {
    const linhas: string[] = [];
    expect(homologationDeployPreflightCli(base, (l) => linhas.push(l))).toBe(0);
    expect(linhas.join('\n')).toContain('HOMOLOGATION_DEPLOY_PREFLIGHT_OK');

    const recusa: string[] = [];
    expect(
      homologationDeployPreflightCli({ ...base, NODE_ENV: 'production' }, (l) =>
        recusa.push(l),
      ),
    ).toBe(1);
    expect(recusa.join('\n')).toContain('HOMOLOGATION_NODE_ENV_IS_PRODUCTION');
  });

  it('nenhuma mensagem serializa valor de env', () => {
    // Um preflight que ecoa a DATABASE_URL vaza a senha no log do deploy.
    // O mesmo vale para as chaves e tokens: uma recusa por formato nao pode
    // ecoar o material que recebeu.
    const segredo = 'senha-super-secreta';
    const chaveRuim = 'chave-que-nao-e-hex-mas-e-secreta';
    const linhas: string[] = [];
    homologationDeployPreflightCli(
      {
        ...base,
        DATABASE_URL: `postgresql://u:${segredo}@db:5432/railway`,
        SECRETS_MASTER_KEY: chaveRuim,
        MFA_ENCRYPTION_KEY: chaveRuim,
        METRICS_TOKEN: chaveRuim,
        JWT_ACCESS_SECRET: chaveRuim,
        OPENAI_API_KEY: chaveRuim,
        MERCADOPAGO_CLIENT_SECRET: chaveRuim,
        CORS_ORIGIN: `https://${segredo}@web.up.railway.app/x`,
      },
      (l) => linhas.push(l),
    );
    expect(linhas.join('\n')).not.toContain(segredo);
    expect(linhas.join('\n')).not.toContain(chaveRuim);
  });
});
