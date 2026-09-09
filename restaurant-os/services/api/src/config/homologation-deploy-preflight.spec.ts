import {
  checkHomologationDeploy,
  homologationDeployPreflightCli,
} from './homologation-deploy-preflight';

/*
 * O AMBIENTE DE HOMOLOGACAO PULA O PREFLIGHT DE PRODUCAO. Este spec e o que
 * torna esse atalho aceitavel: cada caso abaixo e um caminho pelo qual o
 * servico causaria dano com dado real, e cada um tem de RECUSAR o boot.
 */
describe('homologation deploy preflight', () => {
  const base = {
    NODE_ENV: 'development',
    HOMOLOGATION_SANDBOX: 'true',
    APP_GIT_SHA: '1'.repeat(40),
    DATABASE_URL:
      'postgresql://user:senha@db.internal:5432/restaurant_os_homologacao',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
    MFA_ENCRYPTION_KEY_VERSION: '1',
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'all',
    IFOOD_ENABLED: 'true',
    INTEGRATION_WRITES_ENABLED: 'true',
    INTEGRATION_SYNC_ENABLED: 'true',
  };

  const codigos = (env: Record<string, unknown>) =>
    checkHomologationDeploy(env).issues.map((i) => i.code);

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
        DATABASE_URL: 'postgresql://user:senha@db.internal:5432/railway',
      }),
    ).toContain('HOMOLOGATION_DATABASE_NOT_SANDBOX');
  });

  it('aceita as tres marcas de sandbox, e so no nome do banco', () => {
    for (const nome of ['app_homologacao', 'sandbox_db', 'os_staging']) {
      expect(
        codigos({
          ...base,
          DATABASE_URL: `postgresql://u:p@db.internal:5432/${nome}`,
        }),
      ).not.toContain('HOMOLOGATION_DATABASE_NOT_SANDBOX');
    }
    // A marca no HOST nao vale: producao pode viver num host cujo nome a
    // contenha por acaso, e o que decide qual dado sera escrito e o BANCO.
    expect(
      codigos({
        ...base,
        DATABASE_URL: 'postgresql://u:p@homologacao.internal:5432/railway',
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
    for (const name of ['PUBLIC_PIX_ONLINE', 'PUBLIC_CARD_ONLINE']) {
      expect(codigos({ ...base, [name]: 'true' })).toContain(
        'HOMOLOGATION_REAL_PAYMENTS_FORBIDDEN',
      );
    }
  });

  it('recusa alcance externo (e-mail e cadastro publico)', () => {
    for (const name of ['MAIL_ENABLED', 'SELF_SIGNUP_ENABLED']) {
      expect(codigos({ ...base, [name]: 'true' })).toContain(
        'HOMOLOGATION_EXTERNAL_REACH_FORBIDDEN',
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
    expect(codigos({ ...base, INTEGRATION_SYNC_ENABLED: 'auto' })).not.toContain(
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
    const segredo = 'senha-super-secreta';
    const linhas: string[] = [];
    homologationDeployPreflightCli(
      { ...base, DATABASE_URL: `postgresql://u:${segredo}@db:5432/railway` },
      (l) => linhas.push(l),
    );
    expect(linhas.join('\n')).not.toContain(segredo);
  });
});
