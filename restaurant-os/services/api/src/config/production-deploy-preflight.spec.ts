import {
  checkProductionDeploy,
  productionDeployPreflightCli,
} from './production-deploy-preflight';

describe('production deploy preflight', () => {
  const base = {
    NODE_ENV: 'production',
    APP_GIT_SHA: '1'.repeat(40),
    DATABASE_URL: 'postgresql://user@database.internal:5432/app',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
    MFA_ENCRYPTION_KEY_VERSION: '1',
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'api',
    FLEET_PROCESS_ROLE: 'api',
    REALTIME_REDIS_ADAPTER_ENABLED: 'true',
    REDIS_URL: 'rediss://user:secret@redis.internal:6379',
    KAFKA_ENABLED: 'false',
    OUTBOX_RELAY_ENABLED: 'false',
    // Um contrato de producao COMPLETO declara os dois controles cujo defeito e
    // silencioso: sem eles nada quebra visivelmente, e o ambiente sobe com o
    // rate limit num bucket global e o isolamento de tenant sem bloqueio.
    // RFC 1918: fixture de rede privada, nunca sugestao de prod. Ate 02/10/2026
    // era TEST-NET-1 (192.0.2.0/24), que o preflight passou a recusar: em
    // producao o proxy confiavel precisa estar em espaco nao roteavel (m2).
    TRUST_PROXY: '10.0.0.0/8',
    CORS_ORIGIN: 'https://admin.restaurant.example',
    TENANT_GUARD_MODE: 'enforce',
    // Sem este segredo a producao nao publica metrica nem versao do release, e
    // falha com 404: para quem coleta, indistinguivel de rota inexistente.
    METRICS_TOKEN: 'm'.repeat(32),
    METRICS_ENABLED: 'true',
    // O motor de alertas ligado sem chave VAPID e um detector com a sirene
    // desconectada: o problema vira registro no banco e nao alcanca telefone
    // nenhum. Um contrato COMPLETO declara os dois lados juntos.
    ALERTS_ENGINE_ENABLED: 'true',
    VAPID_PUBLIC_KEY: 'v'.repeat(87),
    VAPID_PRIVATE_KEY: 'p'.repeat(43),
    VAPID_SUBJECT: 'mailto:ops@restaurant.example',
    DATABASE_STORAGE_LIMIT_BYTES: 10_737_418_240,
    LOG_PSEUDONYM_KEY: 'l'.repeat(32),
    PUBLIC_STOREFRONT: 'false',
    PUBLIC_PICKUP: 'false',
    PUBLIC_DELIVERY: 'false',
    PUBLIC_PIX_ONLINE: 'false',
    PUBLIC_CARD_ONLINE: 'false',
    TERMINAL_PAYMENTS: 'false',
    TERMINAL_ORDERS: 'false',
    PUBLIC_VOUCHER_ON_DELIVERY: 'false',
    AI_MODE: 'off',
    IFOOD_ENABLED: 'false',
    IFOOD_ORDERS_ENABLED: 'false',
    INTEGRATION_WRITES_ENABLED: 'false',
    IMPERSONATION_ENABLED: 'false',
    SELF_SERVICE_ONBOARDING: 'false',
    DELIVERY_ENABLED: 'false',
    PUBLIC_COUPON: 'false',
    PUBLIC_ADDRESS_MAP: 'false',
    COURIER_LINK: 'false',
    PUBLIC_CUSTOMER_LOGIN: 'false',
    PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'false',
    PUBLIC_TABLE: 'false',
    // 29/08/2026 — o prazo de guarda exige DECISAO, e nao concordancia com um
    // default. `'false'` aqui e um contrato completo: significa "o dono sabe
    // que o relogio existe e escolheu nao liga-lo ainda". Omitir as duas e o
    // que reprova, porque foi assim que o motor de retencao inteiro passou dois
    // meses parado sem nada ficar vermelho.
    RETENTION_SWEEP_ENABLED: 'false',
    RETENTION_PURGE_ENABLED: 'false',
  };

  /** O mesmo contrato, sem as tres variaveis do canal de aviso. */
  function semCanalDeAviso(extra: Record<string, unknown> = {}) {
    const environment: Record<string, unknown> = { ...base, ...extra };
    delete environment.VAPID_PUBLIC_KEY;
    delete environment.VAPID_PRIVATE_KEY;
    delete environment.VAPID_SUBJECT;
    return environment;
  }

  it('accepts a complete API production contract', () => {
    expect(checkProductionDeploy(base, 'api')).toEqual({
      ok: true,
      issues: [],
    });
  });

  it('requires sync and the grant key when scoped management is enabled, leaving legacy deployment compatible', () => {
    const enabled = { ...base, IFOOD_MANAGEMENT_ENABLED: 'true' };
    expect(checkProductionDeploy(enabled, 'api').issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'IFOOD_MANAGEMENT_SYNC_REQUIRED' }),
        expect.objectContaining({
          code: 'IFOOD_PRODUCTION_GRANT_KEY_REQUIRED',
        }),
      ]),
    );
    const valid = checkProductionDeploy(
      {
        ...enabled,
        INTEGRATION_SYNC_ENABLED: 'true',
        IFOOD_PRODUCTION_GRANT_KEY: Buffer.alloc(32, 7).toString('base64'),
      },
      'api',
    );
    expect(
      valid.issues.filter((issue) => issue.code.startsWith('IFOOD_')),
    ).toEqual([]);
  });

  /*
   * A ADMISSAO DO CANARIO (D6, 02/10/2026) e tudo-ou-nada, e o preflight
   * nomeia o erro com um codigo proprio ANTES de a Railway subir um processo
   * que o boot recusaria.
   */
  it('aceita a admissao do canario completa e reprova meia, curta ou repetida', () => {
    const secret = 'c'.repeat(64);
    expect(
      checkProductionDeploy(
        {
          ...base,
          SYNTHETIC_MONITOR_ADMISSION_SECRET: secret,
          SYNTHETIC_MONITOR_STORE_SLUG: 'monitorsintetico',
        },
        'api',
      ),
    ).toEqual({ ok: true, issues: [] });

    for (const [extra, name] of [
      [
        { SYNTHETIC_MONITOR_ADMISSION_SECRET: secret },
        'SYNTHETIC_MONITOR_STORE_SLUG',
      ],
      [
        { SYNTHETIC_MONITOR_STORE_SLUG: 'monitorsintetico' },
        'SYNTHETIC_MONITOR_ADMISSION_SECRET',
      ],
      [
        {
          SYNTHETIC_MONITOR_ADMISSION_SECRET: 'curto-demais',
          SYNTHETIC_MONITOR_STORE_SLUG: 'monitorsintetico',
        },
        'SYNTHETIC_MONITOR_ADMISSION_SECRET',
      ],
      // m1 (02/10/2026): 30 espacos + 2 caracteres tem 32 de comprimento cru,
      // mas o valor USADO (aparado) tem 2 — o schema conta o aparado.
      [
        {
          SYNTHETIC_MONITOR_ADMISSION_SECRET: `${' '.repeat(30)}ab`,
          SYNTHETIC_MONITOR_STORE_SLUG: 'monitorsintetico',
        },
        'SYNTHETIC_MONITOR_ADMISSION_SECRET',
      ],
      // Segredo repetido COM espacos em volta continua sendo o repetido.
      [
        {
          SYNTHETIC_MONITOR_ADMISSION_SECRET: ` ${String(base.JWT_ACCESS_SECRET)} `,
          SYNTHETIC_MONITOR_STORE_SLUG: 'monitorsintetico',
        },
        'SYNTHETIC_MONITOR_ADMISSION_SECRET',
      ],
      [
        {
          SYNTHETIC_MONITOR_ADMISSION_SECRET: secret,
          SYNTHETIC_MONITOR_STORE_SLUG: 'Monitor Sintetico',
        },
        'SYNTHETIC_MONITOR_STORE_SLUG',
      ],
      [
        {
          SYNTHETIC_MONITOR_ADMISSION_SECRET: base.JWT_ACCESS_SECRET,
          SYNTHETIC_MONITOR_STORE_SLUG: 'monitorsintetico',
        },
        'SYNTHETIC_MONITOR_ADMISSION_SECRET',
      ],
    ] as const) {
      const result = checkProductionDeploy({ ...base, ...extra }, 'api');
      expect(result.ok).toBe(false);
      expect(result.issues).toContainEqual({
        code: 'SYNTHETIC_MONITOR_ADMISSION_INVALID',
        name,
      });
      // O valor do segredo nunca aparece no relatorio do preflight.
      expect(JSON.stringify(result)).not.toContain(secret);
    }
  });

  /*
   * O SEGREDO DA PONTE DA LOJA (X11, 02/10/2026) e opcional — ausente, o
   * cabecalho e ignorado —, mas presente precisa ser proprio e longo.
   */
  it('aceita o segredo da ponte da loja proprio e reprova curto ou repetido', () => {
    const secret = 'd'.repeat(48);
    expect(
      checkProductionDeploy(
        { ...base, STOREFRONT_CLIENT_IP_SECRET: secret },
        'api',
      ),
    ).toEqual({ ok: true, issues: [] });
    for (const value of [
      'curto-demais',
      base.JWT_ACCESS_SECRET,
      // m1 (02/10/2026): o aparado e o que vira chave HMAC; 2 bytes reprovam.
      `${' '.repeat(30)}ab`,
      `\t${String(base.JWT_ACCESS_SECRET)}\n`,
    ]) {
      const result = checkProductionDeploy(
        { ...base, STOREFRONT_CLIENT_IP_SECRET: value },
        'api',
      );
      expect(result.ok).toBe(false);
      expect(result.issues).toContainEqual({
        code: 'STOREFRONT_CLIENT_IP_SECRET_INVALID',
        name: 'STOREFRONT_CLIENT_IP_SECRET',
      });
      expect(JSON.stringify(result)).not.toContain(value);
    }
  });

  /*
   * O PRAZO DE GUARDA NAO PODE SUBIR POR OMISSAO — 29/08/2026.
   *
   * Estado medido: `RETENTION_SWEEP_ENABLED` e `RETENTION_PURGE_ENABLED`
   * ausentes do schema e do preflight, ambas com default `'false'` lido direto
   * do `ConfigService`. O motor de retencao completo — incluindo o relogio
   * diario adicionado em 26/08 — nunca rodou uma vez em producao, e nenhum
   * gate, log ou alerta disse isso a ninguem.
   *
   * A prova e escrita pela falha: remover `checkRetentionDecision` deixa os
   * dois testes abaixo vermelhos.
   */
  it('reprova o deploy que nao decidiu sobre o prazo de guarda', () => {
    const environment: Record<string, unknown> = { ...base };
    delete environment.RETENTION_SWEEP_ENABLED;
    delete environment.RETENTION_PURGE_ENABLED;

    const resultado = checkProductionDeploy(environment, 'api');

    expect(resultado.ok).toBe(false);
    expect(resultado.issues).toEqual(
      expect.arrayContaining([
        {
          code: 'RETENTION_DECISION_REQUIRED',
          name: 'RETENTION_SWEEP_ENABLED',
        },
        {
          code: 'RETENTION_DECISION_REQUIRED',
          name: 'RETENTION_PURGE_ENABLED',
        },
      ]),
    );
  });

  it('aceita a decisao de NAO ligar, escrita', () => {
    // Decidir nao ligar e uma decisao valida e passa em silencio. O preflight
    // cobra que ela exista, e nao qual ela e — ligar a purga em producao
    // continua sendo ato do dono.
    expect(
      checkProductionDeploy(
        { ...base, RETENTION_SWEEP_ENABLED: 'false' },
        'api',
      ).issues.filter((issue) => issue.code.startsWith('RETENTION_')),
    ).toEqual([]);
  });

  it('recusa o agendador ligado sem autorizacao de purga', () => {
    // `RetentionMonitor.habilitado()` exige AS DUAS. Ligar so o agendador
    // produz exatamente a mesma linha de log de quem nao ligou nada
    // ("Relogio de retencao desabilitado"), e quem ligou nao teria como saber
    // qual das duas faltou.
    const resultado = checkProductionDeploy(
      { ...base, RETENTION_SWEEP_ENABLED: 'true' },
      'api',
    );

    expect(resultado.ok).toBe(false);
    expect(resultado.issues).toContainEqual({
      code: 'RETENTION_SWEEP_WITHOUT_PURGE',
      name: 'RETENTION_PURGE_ENABLED',
    });
  });

  it('aceita o relogio LIGADO quando as duas chaves concordam', () => {
    expect(
      checkProductionDeploy(
        {
          ...base,
          RETENTION_SWEEP_ENABLED: 'true',
          RETENTION_PURGE_ENABLED: 'true',
        },
        'api',
      ),
    ).toEqual({ ok: true, issues: [] });
  });

  /**
   * DETECTOR LIGADO EXIGE SIRENE LIGADA.
   *
   * O estado recusado aqui foi medido em producao em 15/08/2026: as tres
   * variaveis VAPID ausentes no servico da API. Enquanto o preflight passava
   * feliz, todo alerta operacional — caixa que nao bate, comanda parada,
   * estoque no negativo — era gravado e morria dentro do banco. E por isso que
   * ele nunca foi configurado: nada nunca reclamou.
   */
  it('recusa o motor de alertas ligado sem o canal de aviso', () => {
    const result = checkProductionDeploy(semCanalDeAviso(), 'api');

    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([
      { code: 'ALERT_PUSH_CHANNEL_REQUIRED', name: 'VAPID_PRIVATE_KEY' },
      { code: 'ALERT_PUSH_CHANNEL_REQUIRED', name: 'VAPID_PUBLIC_KEY' },
      { code: 'ALERT_PUSH_CHANNEL_REQUIRED', name: 'VAPID_SUBJECT' },
    ]);
  });

  /**
   * `auto` e a ausencia da variavel resolvem para LIGADO num processo de
   * producao (BACKGROUND_JOBS_MODE=queue). Um default silencioso nao pode virar
   * a porta dos fundos do contrato.
   */
  it.each(['auto', undefined] as const)(
    'ALERTS_ENGINE_ENABLED=%s conta como motor ligado e exige o canal',
    (modo) => {
      const result = checkProductionDeploy(
        semCanalDeAviso({ ALERTS_ENGINE_ENABLED: modo }),
        'api',
      );

      expect(
        result.issues.filter(
          (issue) => issue.code === 'ALERT_PUSH_CHANNEL_REQUIRED',
        ),
      ).toHaveLength(3);
    },
  );

  /**
   * A UNICA saida legitima: desligar o motor por escrito. Ai nao ha promessa
   * quebrada — o operador declarou que este servidor nao avisa ninguem, e o
   * arranque do transporte grita a mesma coisa de qualquer jeito.
   */
  it('aceita a ausencia do canal quando o motor esta desligado por escrito', () => {
    const result = checkProductionDeploy(
      semCanalDeAviso({ ALERTS_ENGINE_ENABLED: 'false' }),
      'api',
    );

    expect(result).toEqual({ ok: true, issues: [] });
  });

  /**
   * Chave curta demais e chave ausente tem a MESMA correcao. O schema so sabe
   * dizer "muito curto"; sem este mapeamento o operador procuraria dois
   * defeitos diferentes onde ha um so.
   */
  it('chave VAPID truncada cai no mesmo codigo da ausente', () => {
    const result = checkProductionDeploy(
      { ...base, VAPID_PRIVATE_KEY: 'p'.repeat(12) },
      'api',
    );

    expect(result.issues).toEqual([
      { code: 'ALERT_PUSH_CHANNEL_REQUIRED', name: 'VAPID_PRIVATE_KEY' },
    ]);
  });

  /** Worker e consumer criam alerta; quem ENTREGA e o processo que serve HTTP. */
  it.each(['worker', 'consumer'] as const)(
    'nao exige o canal de aviso no profile %s',
    (profile) => {
      const result = checkProductionDeploy(
        semCanalDeAviso({
          BACKGROUND_JOBS_ROLE: 'worker',
          BACKGROUND_JOBS_MODE: profile === 'consumer' ? 'off' : 'queue',
        }),
        profile,
      );

      expect(
        result.issues.some(
          (issue) => issue.code === 'ALERT_PUSH_CHANNEL_REQUIRED',
        ),
      ).toBe(false);
    },
  );

  it('aceita canario somente no processo API sem consumidor local', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        TENANT_GUARD_MODE: 'canary',
        BACKGROUND_JOB_SCHEDULERS_ENABLED: 'false',
        TENANT_GUARD_CANARY_SCOPES: JSON.stringify({
          version: 1,
          change_id: 'CHG-20260813-001',
          scopes: [
            {
              tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              action: 'enforce',
            },
          ],
        }),
      },
      'api',
    );
    expect(result).toEqual({ ok: true, issues: [] });
  });

  it.each(['worker', 'consumer'] as const)(
    'recusa canario no profile %s',
    (profile) => {
      const environment = {
        ...base,
        TENANT_GUARD_MODE: 'canary',
        BACKGROUND_JOB_SCHEDULERS_ENABLED: 'false',
        TENANT_GUARD_CANARY_SCOPES: JSON.stringify({
          version: 1,
          change_id: 'CHG-20260813-001',
          scopes: [
            {
              tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              action: 'enforce',
            },
          ],
        }),
      };
      expect(checkProductionDeploy(environment, profile).issues).toContainEqual(
        {
          code: 'TENANT_GUARD_CANARY_API_ONLY',
          name: 'TENANT_GUARD_MODE',
        },
      );
    },
  );

  it('recusa canario sem JSON canonico sem serializar os IDs', () => {
    const secretIdentifier = 'not-a-canonical-tenant-id';
    const result = checkProductionDeploy(
      {
        ...base,
        TENANT_GUARD_MODE: 'canary',
        BACKGROUND_JOB_SCHEDULERS_ENABLED: 'false',
        TENANT_GUARD_CANARY_SCOPES: JSON.stringify({
          version: 1,
          change_id: 'CHG-20260813-001',
          scopes: [{ tenant_id: secretIdentifier, action: 'enforce' }],
        }),
      },
      'api',
    );
    expect(result.issues).toContainEqual({
      code: 'TENANT_GUARD_CANARY_SCOPES_INVALID',
      name: 'TENANT_GUARD_CANARY_SCOPES',
    });
    expect(JSON.stringify(result)).not.toContain(secretIdentifier);
  });

  it('recusa candidate API que ainda possui ownership de schedulers', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        TENANT_GUARD_MODE: 'canary',
        BACKGROUND_JOB_SCHEDULERS_ENABLED: 'true',
        TENANT_GUARD_CANARY_SCOPES: JSON.stringify({
          version: 1,
          change_id: 'CHG-20260813-001',
          scopes: [
            {
              tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              action: 'enforce',
            },
          ],
        }),
      },
      'api',
    );
    expect(result.issues).toContainEqual({
      code: 'TENANT_GUARD_CANARY_PROCESS_UNSAFE',
      name: 'TENANT_GUARD_MODE',
    });
  });

  /**
   * A PAREDE QUE REPROVAVA O DEPLOY INTEIRO POR CAUSA DE UMA CREDENCIAL.
   *
   * Ate 17/08/2026 qualquer valor em `PAGSEGURO_TOKEN` derrubava o
   * `Pre deploy command` do servico de producao — cozinha, salao, caixa e
   * entregas junto —, porque as quatro rotas de pagamento eram
   * `CANONICAL_DEFAULT_OFF` e a credencial as transformava em 500. A parede
   * estava certa sobre o fato e errada sobre a dose.
   *
   * O que a substituiu foi a classificacao REAL das rotas (recibo em
   * `pix-charges`/`refund`, `PROVIDER_CONVERGENCE` em `refresh`/`reconcile`).
   * Este teste guarda as duas metades do resultado: a credencial passa, e ela
   * continua sem aparecer em nenhum lugar da saida.
   */
  it.each(['sandbox-token-secret', 'production-token-secret'])(
    'aceita PAGSEGURO_TOKEN depois que as rotas de pagamento ganharam politica propria',
    (token) => {
      const result = checkProductionDeploy(
        { ...base, PAGSEGURO_TOKEN: token },
        'api',
      );

      expect(result).toEqual({ ok: true, issues: [] });
      expect(JSON.stringify(result)).not.toContain(token);
    },
  );

  it('CLI aprova o deploy com a credencial PagSeguro e nunca a imprime', () => {
    const token = 'PAGSEGURO_SECRET_MUST_NOT_LEAK';
    const lines: string[] = [];

    expect(
      productionDeployPreflightCli(
        ['api'],
        { ...base, PAGSEGURO_TOKEN: token },
        (line) => lines.push(line),
      ),
    ).toBe(0);
    expect(lines).toEqual([
      JSON.stringify({
        code: 'PRODUCTION_DEPLOY_PREFLIGHT_OK',
        name: 'api',
      }),
    ]);
    expect(lines.join('')).not.toContain(token);
  });

  /*
   * ESTE TESTE ERA O INVERSO ATE 25/08/2026: exigia que o preflight RECUSASSE o
   * boot com `PUBLIC_PIX_ONLINE=true`. A parede saiu como canario com criterio
   * de reversao — o motivo inteiro esta em release-capabilities.ts, e nao se
   * repete aqui. O que este caso passa a guardar e o limite da abertura: ela
   * abriu capacidades NOMEADAS, e nao a familia de dinheiro.
   *
   * EM 26/08/2026 O CARTAO ENTROU NO MESMO LADO. A metade final do caso exigia
   * `BLK_CARD_001_NOT_APPROVED` com `PUBLIC_CARD_ONLINE=true`; o dono aprovou o
   * bloqueio (docs/releases/cartao-online-decisao-do-dono-2026-08-26.md) e essa
   * exigencia virou mentira. Ela foi trocada por duas outras, e nenhuma prova
   * se perdeu: a mesma comparacao de conjunto que o Pix usa, agora tambem para
   * o cartao, MAIS a maquininha ocupando o lugar de parede que ainda recusa o
   * boot. Sem essa terceira parte o caso pararia de guardar o limite e passaria
   * a so celebrar as aberturas.
   */
  it('aceita Pix e cartao publicos, sem soltar as outras paredes de dinheiro', () => {
    const pix = checkProductionDeploy(
      {
        ...base,
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_PIX_ONLINE: 'true',
      },
      'api',
    );

    /*
     * A AFIRMACAO CERTA E DE DIFERENCA, e nao `ok: true`.
     *
     * A revisao adversarial apontou, com razao, que filtrar por
     * `name === 'PUBLIC_PIX_ONLINE'` deixaria passar um bloqueio novo que
     * recusasse o boot com OUTRO rotulo. Mas `ok: true` tambem nao serve: o
     * fixture `base` nao e um ambiente de producao completo de proposito, entao
     * ele carrega recusas que nada tem a ver com Pix — e o teste passaria a
     * medir a completude do fixture.
     *
     * O que este caso realmente afirma: ligar o Pix nao ACRESCENTA recusa
     * nenhuma. A comparacao e do conjunto inteiro contra o mesmo ambiente com a
     * capacidade desligada, entao um bloqueio novo aparece aqui com qualquer
     * rotulo que ele tenha.
     */
    const semPix = checkProductionDeploy(
      {
        ...base,
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_PIX_ONLINE: 'false',
      },
      'api',
    );
    const serializa = (r: { issues: Array<{ code: string; name: string }> }) =>
      r.issues.map((i) => `${i.code}/${i.name}`).sort();

    expect(serializa(pix)).toEqual(serializa(semPix));
    expect(
      pix.issues.filter((issue) => issue.name === 'PUBLIC_PIX_ONLINE'),
    ).toEqual([]);

    /*
     * O CARTAO, PELA MESMA REGUA — e de proposito pela mesma, e nao por
     * `not.toContainEqual('BLK_CARD_001_NOT_APPROVED')`. Aquilo provaria so que
     * um rotulo especifico sumiu; um bloqueio novo com outro nome passaria
     * batido. A diferenca de conjunto pega qualquer rotulo.
     */
    const cartao = checkProductionDeploy(
      {
        ...base,
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_CARD_ONLINE: 'true',
      },
      'api',
    );
    const semCartao = checkProductionDeploy(
      {
        ...base,
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_CARD_ONLINE: 'false',
      },
      'api',
    );

    expect(serializa(cartao)).toEqual(serializa(semCartao));
    expect(
      cartao.issues.filter((issue) => issue.name === 'PUBLIC_CARD_ONLINE'),
    ).toEqual([]);

    // A MAQUININHA NAO ANDOU JUNTO, e este e o limite que o caso guarda.
    // TERMINAL_PAYMENTS esta em BLOCKED_HARDWARE (BLK-TEF-001): a evidencia que
    // fecha aquele bloqueio nao e assinatura nem teste, e aparelho real caindo
    // no meio de uma cobranca. Ligar os dois trilhos abertos e a maquininha
    // junto tem de continuar derrubando o boot, nomeando SO a maquininha.
    const comMaquininha = checkProductionDeploy(
      {
        ...base,
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_PIX_ONLINE: 'true',
        PUBLIC_CARD_ONLINE: 'true',
        TERMINAL_PAYMENTS: 'true',
        TERMINAL_ORDERS: 'true',
      },
      'api',
    );

    expect(comMaquininha.ok).toBe(false);
    expect(comMaquininha.issues).toContainEqual({
      code: 'BLK_TEF_001_NOT_CERTIFIED',
      name: 'TERMINAL_PAYMENTS',
    });
    expect(comMaquininha.issues).toContainEqual({
      code: 'TERMINAL_ORDERS_CERTIFICATION_REQUIRED',
      name: 'TERMINAL_ORDERS',
    });
  });

  it('cupom e vale na porta nao acrescentam exigencia de provider online ao preflight', () => {
    const storefront = {
      ...base,
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_PICKUP: 'true',
    };
    const disabled = checkProductionDeploy(storefront, 'api');
    const enabled = checkProductionDeploy(
      {
        ...storefront,
        PUBLIC_COUPON: 'true',
        PUBLIC_VOUCHER_ON_DELIVERY: 'true',
      },
      'api',
    );
    // Compare todas as recusas: renomear uma parede nao pode esconder sua volta.
    expect(enabled).toEqual(disabled);
    expect(
      enabled.issues.filter((issue) =>
        ['PUBLIC_COUPON', 'PUBLIC_VOUCHER_ON_DELIVERY'].includes(issue.name),
      ),
    ).toEqual([]);
  });

  it('recusa todas as entradas INT-01 sem homologacao de provider', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        IFOOD_ENABLED: 'true',
        INTEGRATION_WRITES_ENABLED: 'true',
        INTEGRATION_SYNC_ENABLED: 'true',
        IFOOD_WEBHOOK_ENABLED: 'true',
        WEBHOOKS_ENABLED: 'true',
      },
      'api',
    );

    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        { code: 'INT_01_NOT_CERTIFIED', name: 'IFOOD_ENABLED' },
        {
          code: 'INT_01_NOT_CERTIFIED',
          name: 'INTEGRATION_WRITES_ENABLED',
        },
        { code: 'INT_01_NOT_CERTIFIED', name: 'IFOOD_WEBHOOK_ENABLED' },
        { code: 'INT_01_NOT_CERTIFIED', name: 'WEBHOOKS_ENABLED' },
      ]),
    );
  });

  it('recusa o header de homologacao do Financial v3 em producao (dado sintetico com carimbo de extrato)', () => {
    const on = checkProductionDeploy(
      { ...base, IFOOD_FINANCIAL_HOMOLOGATION_HEADER: 'true' },
      'api',
    );
    expect(on.ok).toBe(false);
    expect(on.issues).toEqual(
      expect.arrayContaining([
        {
          code: 'FINANCIAL_HOMOLOGATION_HEADER_IN_PRODUCTION',
          name: 'IFOOD_FINANCIAL_HOMOLOGATION_HEADER',
        },
      ]),
    );

    // Desligado explicitamente ou ausente (default `false`): nenhuma queixa.
    for (const environment of [
      { ...base, IFOOD_FINANCIAL_HOMOLOGATION_HEADER: 'false' },
      base,
    ]) {
      const result = checkProductionDeploy(environment, 'api');
      expect(
        result.issues.filter(
          (issue) =>
            issue.code === 'FINANCIAL_HOMOLOGATION_HEADER_IN_PRODUCTION' ||
            issue.name === 'IFOOD_FINANCIAL_HOMOLOGATION_HEADER',
        ),
      ).toEqual([]);
    }
  });

  it('as demais paredes condicionais continuam recusando o boot', () => {
    const walls = [
      [
        { IMPERSONATION_ENABLED: 'true' },
        'SUP_01_NOT_CERTIFIED',
        'IMPERSONATION_ENABLED',
      ],
      [
        { SELF_SERVICE_ONBOARDING: 'true' },
        'SELF_SERVICE_ONBOARDING_NOT_CERTIFIED',
        'SELF_SERVICE_ONBOARDING',
      ],
    ] as const;

    for (const [overrides, code, name] of walls) {
      const result = checkProductionDeploy({ ...base, ...overrides }, 'api');
      expect(result.ok).toBe(false);
      expect(result.issues).toContainEqual({ code, name });
    }
  });

  it('delivery publico ligado com as dependencias nao tropeça em parede de catalogo', () => {
    /*
     * A linha do delivery saiu da tabela acima em 27/08/2026 (canario do dono,
     * docs/releases/delivery-publico-decisao-do-dono-2026-08-27.md). Este caso
     * e a ausencia AFIRMADA: com storefront e modulo admin de entregas
     * ligados, nenhum issue de DL-01 nem de dependencia pode citar
     * PUBLIC_DELIVERY. Repor a entrada na parede deixa este caso vermelho.
     */
    const result = checkProductionDeploy(
      {
        ...base,
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_DELIVERY: 'true',
        DELIVERY_ENABLED: 'true',
      },
      'api',
    );
    expect(
      result.issues.filter(
        (issue) =>
          issue.name === 'PUBLIC_DELIVERY' ||
          issue.code === 'DL_01_NOT_CERTIFIED',
      ),
    ).toEqual([]);
  });

  /**
   * A PAREDE DE DURABILIDADE VOLTOU, E AGORA MEDE A COISA CERTA.
   *
   * O stop-ship INT-01 barra a publicacao por falta de homologacao. Esta
   * segunda parede permanece independente: se um dia INT-01 for certificado,
   * qualquer comando sem desfecho classificado ainda reprova com o codigo
   * historico. Defesa de durabilidade nao e waiver de certificacao.
   */
  it('recusa a escrita em provider quando algum comando fica sem desfecho classificado', () => {
    jest.isolateModules(() => {
      jest.doMock('../integrations/provider-command-journal', () => ({
        // Um comando novo entrou pelo schema e ninguem decidiu o que fazer com
        // ele num timeout: e exatamente o estado que a parede existe para pegar.
        unclassifiedProviderCommandTypes: () => ['REFUND_ORDER'],
      }));
      const { checkProductionDeploy: check } = jest.requireActual<
        typeof import('./production-deploy-preflight')
      >('./production-deploy-preflight');

      const result = check(
        {
          ...base,
          IFOOD_ENABLED: 'true',
          INTEGRATION_WRITES_ENABLED: 'true',
          INTEGRATION_SYNC_ENABLED: 'true',
        },
        'api',
      );

      expect(result.ok).toBe(false);
      expect(result.issues).toContainEqual({
        code: 'PROVIDER_IDEMPOTENCY_REQUIRED',
        name: 'INTEGRATION_WRITES_ENABLED',
      });
    });
  });

  /**
   * A parede nao pode virar um imposto sobre quem nem escreve: com a escrita
   * desligada nenhum comando sai, e recusar o boot por um contrato incompleto
   * que ninguem pode exercer seria a mesma proibicao cega que ela substituiu.
   */
  it('nao cobra o contrato de comandos quando a escrita esta desligada', () => {
    jest.isolateModules(() => {
      jest.doMock('../integrations/provider-command-journal', () => ({
        unclassifiedProviderCommandTypes: () => ['REFUND_ORDER'],
      }));
      const { checkProductionDeploy: check } = jest.requireActual<
        typeof import('./production-deploy-preflight')
      >('./production-deploy-preflight');

      expect(check({ ...base }, 'api')).toEqual({ ok: true, issues: [] });
    });
  });

  it('recusa candidato sem SHA ou com duas procedencias divergentes', () => {
    expect(
      checkProductionDeploy({ ...base, APP_GIT_SHA: undefined }, 'api').issues,
    ).toContainEqual({ code: 'RELEASE_SHA_REQUIRED', name: 'APP_GIT_SHA' });
    expect(
      checkProductionDeploy(
        {
          ...base,
          APP_GIT_SHA: '1'.repeat(40),
          RAILWAY_GIT_COMMIT_SHA: '2'.repeat(40),
        },
        'api',
      ).issues,
    ).toContainEqual({ code: 'RELEASE_SHA_CONFLICT', name: 'APP_GIT_SHA' });
  });

  it('recusa perfil beta implicito e contraditorio', () => {
    const missing = { ...base } as Record<string, unknown>;
    delete missing.PUBLIC_DELIVERY;
    expect(checkProductionDeploy(missing, 'api').issues).toContainEqual({
      code: 'RELEASE_CAPABILITY_REQUIRED',
      name: 'PUBLIC_DELIVERY',
    });

    expect(
      checkProductionDeploy({ ...base, PUBLIC_DELIVERY: 'true' }, 'api').issues,
    ).toContainEqual({
      code: 'PUBLIC_DELIVERY_DEPENDENCY_REQUIRED',
      name: 'PUBLIC_DELIVERY',
    });
  });

  it('recusa ate um provider OpenAI completamente configurado no beta', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: `sk-${'x'.repeat(32)}`,
        AI_SAFETY_IDENTIFIER_SECRET: 's'.repeat(32),
        AI_DAILY_COST_CAP_CENTS: 5_000,
      },
      'api',
    );
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        {
          code: 'AI_EXTERNAL_PROVIDER_NOT_CERTIFIED',
          name: 'AI_PROVIDER',
        },
        {
          code: 'AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED',
          name: 'OPENAI_API_KEY',
        },
      ]),
    );
  });

  /*
   * PUBLIC_PIX_ONLINE SAIU DESTA TABELA EM 26/08/2026, e a linha estava aqui
   * por acidente. A parede de catalogo do Pix ja tinha virado canario em
   * 25/08; o que ainda derrubava o boot era outra coisa — `base` declara
   * `PUBLIC_STOREFRONT=false`, e o resolver emitia
   * `PUBLIC_STOREFRONT_REQUIRED/PUBLIC_PIX_ONLINE`. Ou seja: este caso passou a
   * afirmar que Pix no PDV exige loja publica aberta, que e exatamente o
   * defeito corrigido em release-capabilities.ts, e nao a certificacao que o
   * nome do teste promete. O caso "aceita Pix e cartao publicos" acima continua
   * guardando o limite da abertura por diferenca de conjunto.
   *
   * PUBLIC_CARD_ONLINE SAIU DESTA TABELA EM 26/08/2026, e por um motivo
   * legitimo: o dono aprovou BLK-CARD-001
   * (docs/releases/cartao-online-decisao-do-dono-2026-08-26.md) e a entrada
   * saiu do catalogo. A LINHA NAO FOI APAGADA — foi trocada por
   * TERMINAL_PAYMENTS. O que esta tabela mede e que o perfil beta recusa
   * ATIVACAO de pacote condicional proibido, e essa medida so existe enquanto
   * houver ao menos um pacote de dinheiro ainda proibido na lista. Hoje ha
   * exatamente um: a maquininha, sob BLK-TEF-001 (`BLOCKED_HARDWARE`), cuja
   * evidencia e aparelho real e nao assinatura. Apagar a linha em vez de
   * troca-la teria removido a unica coisa que impede a proxima parede de
   * dinheiro de cair sem ninguem perceber.
   */
  it.each([
    ['PUBLIC_DELIVERY', { DELIVERY_ENABLED: 'true', PUBLIC_DELIVERY: 'true' }],
    ['TERMINAL_PAYMENTS', { TERMINAL_PAYMENTS: 'true' }],
    [
      'IFOOD_ENABLED',
      {
        IFOOD_ENABLED: 'true',
        INTEGRATION_WRITES_ENABLED: 'true',
        INTEGRATION_SYNC_ENABLED: 'true',
      },
    ],
    [
      'INTEGRATION_WRITES_ENABLED',
      {
        INTEGRATION_WRITES_ENABLED: 'true',
        INTEGRATION_SYNC_ENABLED: 'true',
      },
    ],
    [
      'AI_MODE',
      {
        AI_MODE: 'shadow',
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: `sk-${'x'.repeat(32)}`,
        AI_SAFETY_IDENTIFIER_SECRET: 's'.repeat(32),
        AI_DAILY_COST_CAP_CENTS: 5_000,
      },
    ],
    ['IMPERSONATION_ENABLED', { IMPERSONATION_ENABLED: 'true' }],
    [
      'SELF_SERVICE_ONBOARDING',
      {
        SELF_SERVICE_ONBOARDING: 'true',
      },
    ],
  ] as const)(
    'recusa ativacao do pacote condicional %s no perfil beta',
    (name, overrides) => {
      expect(
        checkProductionDeploy({ ...base, ...overrides }, 'api').issues,
      ).toContainEqual(expect.objectContaining({ name }));
    },
  );

  it('trata o perfil como producao mesmo se o chamador omitir NODE_ENV', () => {
    const environment: Record<string, unknown> = {
      ...base,
      IMPERSONATION_ENABLED: 'true',
    };
    delete environment.NODE_ENV;

    expect(checkProductionDeploy(environment, 'api').issues).toContainEqual({
      code: 'SUP_01_NOT_CERTIFIED',
      name: 'IMPERSONATION_ENABLED',
    });
  });

  it('aceita entregas admin e IA read-only deterministica no contrato de producao', () => {
    // DL-01 (modulo admin) e AI-01 read-only deterministico certificados em
    // 14/08/2026 — docs/releases/dl01-certification-2026-08-14.md e
    // docs/releases/ai01-readonly-certification-2026-08-14.md. A parede da
    // credencial externa (AI_EXTERNAL_PROVIDER_*) continua coberta pelos
    // testes vizinhos.
    expect(
      checkProductionDeploy(
        {
          ...base,
          DELIVERY_ENABLED: 'true',
          AI_MODE: 'read-only',
          AI_PROVIDER: 'deterministic',
        },
        'api',
      ),
    ).toEqual({ ok: true, issues: [] });
  });

  it('nomeia a parede condicional mesmo quando o schema tambem falha', () => {
    // O fan-out de saida sem `SECRETS_MASTER_KEY` derruba o schema; a parede
    // condicional (aqui, a de suporte) tem de aparecer do mesmo jeito, senao o
    // operador conserta a chave e so entao descobre a ativacao proibida.
    const environment: Record<string, unknown> = {
      ...base,
      WEBHOOKS_ENABLED: 'true',
      IMPERSONATION_ENABLED: 'true',
    };

    expect(checkProductionDeploy(environment, 'api').issues).toEqual(
      expect.arrayContaining([
        { code: 'SUP_01_NOT_CERTIFIED', name: 'IMPERSONATION_ENABLED' },
        { code: 'SECRETS_MASTER_KEY_REQUIRED', name: 'SECRETS_MASTER_KEY' },
      ]),
    );
  });

  it('recusa chaves de IA mesmo sem a flag principal', () => {
    const openAiKey = `sk-${'z'.repeat(32)}`;
    const anthropicKey = `sk-ant-${'y'.repeat(32)}`;
    const result = checkProductionDeploy(
      {
        ...base,
        OPENAI_API_KEY: openAiKey,
        ANTHROPIC_API_KEY: anthropicKey,
      },
      'api',
    );

    expect(result.issues).toEqual(
      expect.arrayContaining([
        {
          code: 'AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED',
          name: 'OPENAI_API_KEY',
        },
        {
          code: 'AI_CLAUDE_PRODUCTION_NOT_APPROVED',
          name: 'ANTHROPIC_API_KEY',
        },
      ]),
    );
    expect(JSON.stringify(result)).not.toContain(openAiKey);
    expect(JSON.stringify(result)).not.toContain(anthropicKey);
  });

  describe('Claude em producao (BLK-AI-CLAUDE-001)', () => {
    const claude = {
      ...base,
      AI_MODE: 'read-only',
      AI_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: `sk-ant-${'c'.repeat(40)}`,
      AI_DAILY_COST_CAP_CENTS: 5_000,
    } as const;

    it('aceita o Claude completo com o aceite explicito do dono', () => {
      expect(
        checkProductionDeploy(
          { ...claude, AI_PRODUCTION_APPROVED_PROVIDER: 'anthropic' },
          'api',
        ),
      ).toEqual({ ok: true, issues: [] });
    });

    it('recusa o Claude sem o aceite, nomeando provider e chave', () => {
      const result = checkProductionDeploy(claude, 'api');
      expect(result.ok).toBe(false);
      expect(result.issues).toEqual(
        expect.arrayContaining([
          { code: 'AI_CLAUDE_PRODUCTION_NOT_APPROVED', name: 'AI_PROVIDER' },
          {
            code: 'AI_CLAUDE_PRODUCTION_NOT_APPROVED',
            name: 'ANTHROPIC_API_KEY',
          },
        ]),
      );
      expect(JSON.stringify(result)).not.toContain(claude.ANTHROPIC_API_KEY);
    });

    it('nao deixa o aceite do Claude abrir a OpenAI', () => {
      const result = checkProductionDeploy(
        {
          ...base,
          AI_MODE: 'read-only',
          AI_PROVIDER: 'openai',
          OPENAI_API_KEY: `sk-${'x'.repeat(32)}`,
          AI_SAFETY_IDENTIFIER_SECRET: 's'.repeat(32),
          AI_DAILY_COST_CAP_CENTS: 5_000,
          AI_PRODUCTION_APPROVED_PROVIDER: 'anthropic',
        },
        'api',
      );
      expect(result.issues).toEqual(
        expect.arrayContaining([
          { code: 'AI_EXTERNAL_PROVIDER_NOT_CERTIFIED', name: 'AI_PROVIDER' },
          {
            code: 'AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED',
            name: 'OPENAI_API_KEY',
          },
        ]),
      );
    });

    it('com aceite, exige chave mas nao franquia monetaria por conta', () => {
      const approved = {
        ...claude,
        AI_PRODUCTION_APPROVED_PROVIDER: 'anthropic',
      };
      expect(
        checkProductionDeploy({ ...approved, ANTHROPIC_API_KEY: '' }, 'api')
          .issues,
      ).toContainEqual({
        code: 'AI_ANTHROPIC_API_KEY_REQUIRED',
        name: 'ANTHROPIC_API_KEY',
      });
      expect(
        checkProductionDeploy(
          { ...approved, AI_DAILY_COST_CAP_CENTS: 0 },
          'api',
        ).issues,
      ).toEqual([]);
    });

    it('com aceite, shadow e autonomous seguem bloqueados', () => {
      expect(
        checkProductionDeploy(
          {
            ...claude,
            AI_PRODUCTION_APPROVED_PROVIDER: 'anthropic',
            AI_MODE: 'autonomous',
          },
          'api',
        ).issues,
      ).toContainEqual({ code: 'AI_01_AI_02_NOT_CERTIFIED', name: 'AI_MODE' });
    });
  });

  it('reports actionable AI provider preflight failures without values', () => {
    const missingKey = checkProductionDeploy(
      {
        ...base,
        AI_PROVIDER: 'openai',
        AI_SAFETY_IDENTIFIER_SECRET: 's'.repeat(32),
        AI_DAILY_COST_CAP_CENTS: 5_000,
      },
      'api',
    );
    expect(missingKey.issues).toContainEqual({
      code: 'AI_OPENAI_API_KEY_REQUIRED',
      name: 'OPENAI_API_KEY',
    });

    const withoutCap = checkProductionDeploy(
      {
        ...base,
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: `sk-${'x'.repeat(32)}`,
        AI_SAFETY_IDENTIFIER_SECRET: 's'.repeat(32),
        AI_DAILY_COST_CAP_CENTS: 0,
      },
      'api',
    );
    expect(withoutCap.issues).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'AI_DAILY_COST_CAP_CENTS' }),
      ]),
    );
    expect(JSON.stringify(missingKey)).not.toContain('sk-');
  });

  it('refuses an API deploy without TRUST_PROXY', () => {
    for (const value of [undefined, '', '   ', 'false', 'FALSE']) {
      const environment: Record<string, unknown> = { ...base };
      if (value === undefined) delete environment.TRUST_PROXY;
      else environment.TRUST_PROXY = value;

      const result = checkProductionDeploy(environment, 'api');
      expect(result.ok).toBe(false);
      expect(result.issues).toContainEqual({
        code: 'TRUST_PROXY_REQUIRED',
        name: 'TRUST_PROXY',
      });
    }
  });

  it('accepts only explicit IP/CIDR allowlists for production TRUST_PROXY', () => {
    // `100.64.0.0/10`: a faixa do proxy da Railway (X11, 02/10/2026) — o
    // valor de producao precisa passar no preflight que a protege.
    for (const value of [
      '10.0.0.1',
      '10.0.0.0/8',
      'fd00::/8',
      '100.64.0.0/10',
      '127.0.0.1/32',
    ]) {
      const result = checkProductionDeploy(
        { ...base, TRUST_PROXY: value },
        'api',
      );
      expect(result.issues).not.toContainEqual({
        code: 'TRUST_PROXY_REQUIRED',
        name: 'TRUST_PROXY',
      });
      expect(result.issues).not.toContainEqual({
        code: 'TRUST_PROXY_INVALID',
        name: 'TRUST_PROXY',
      });
    }
  });

  it.each([
    '1',
    '2',
    'true',
    '0',
    '-1',
    'loopback',
    '0.0.0.0/0',
    '::/0',
    '10.0.0.0/99',
    // m2 (02/10/2026): CIDR publico, ou as duas metades da internet.
    '100.0.0.0/8',
    '0.0.0.0/1,128.0.0.0/1',
    '::/1,8000::/1',
    '192.0.2.0/24',
  ])('refuses an unsafe TRUST_PROXY value: %s', (value) => {
    expect(
      checkProductionDeploy({ ...base, TRUST_PROXY: value }, 'api').issues,
    ).toContainEqual({ code: 'TRUST_PROXY_INVALID', name: 'TRUST_PROXY' });
  });

  it('requires a canonical HTTPS administrative origin', () => {
    const absent = { ...base } as Record<string, unknown>;
    delete absent.CORS_ORIGIN;
    expect(checkProductionDeploy(absent, 'api').issues).toContainEqual({
      code: 'BROWSER_ADMIN_ORIGIN_REQUIRED',
      name: 'CORS_ORIGIN',
    });

    for (const value of [
      'http://localhost:5173',
      '*',
      'https://host.test/path',
    ]) {
      expect(
        checkProductionDeploy({ ...base, CORS_ORIGIN: value }, 'api').issues,
      ).toContainEqual({ code: 'BROWSER_ORIGIN_INVALID', name: 'CORS_ORIGIN' });
    }
  });

  it('keeps live Partner Swagger default-off', () => {
    expect(
      checkProductionDeploy(
        { ...base, PARTNER_API_DOCS_ENABLED: 'true' },
        'api',
      ).issues,
    ).toContainEqual({
      code: 'PARTNER_API_DOCS_PRODUCTION_FORBIDDEN',
      name: 'PARTNER_API_DOCS_ENABLED',
    });
  });

  it('does not demand TRUST_PROXY from processes without HTTP', () => {
    const worker: Record<string, unknown> = {
      ...base,
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_TOPOLOGY: 'lanes',
      BACKGROUND_JOBS_WORKER_LANES: 'critical',
      WORKER_HEALTH_ENABLED: 'true',
    };
    delete worker.TRUST_PROXY;

    expect(checkProductionDeploy(worker, 'worker').issues).not.toContainEqual({
      code: 'TRUST_PROXY_REQUIRED',
      name: 'TRUST_PROXY',
    });
  });

  it('refuses any profile that leaves TENANT_GUARD_MODE implicit', () => {
    const environment: Record<string, unknown> = { ...base };
    delete environment.TENANT_GUARD_MODE;

    const result = checkProductionDeploy(environment, 'api');
    expect(result.ok).toBe(false);
    expect(result.issues).toContainEqual({
      code: 'TENANT_GUARD_MODE_ENFORCE_REQUIRED',
      name: 'TENANT_GUARD_MODE',
    });
  });

  it('accepts enforce and refuses log/off in every production profile', () => {
    for (const mode of ['log', 'off']) {
      const result = checkProductionDeploy(
        { ...base, TENANT_GUARD_MODE: mode },
        'api',
      );
      expect(result.issues).toContainEqual({
        code: 'TENANT_GUARD_MODE_ENFORCE_REQUIRED',
        name: 'TENANT_GUARD_MODE',
      });
    }

    expect(checkProductionDeploy(base, 'api').issues).not.toContainEqual({
      code: 'TENANT_GUARD_MODE_ENFORCE_REQUIRED',
      name: 'TENANT_GUARD_MODE',
    });
  });

  it('recusa uma API de producao sem METRICS_TOKEN', () => {
    // Ausente, vazio e so-espaco chegam pelo mesmo lugar para o operador: as
    // guardas fazem trim antes de comparar, entao os tres significam "sem
    // segredo" e apagam /api/metrics, /api/health/version e o outbox de uma vez.
    for (const value of [undefined, '', '   ']) {
      const environment: Record<string, unknown> = { ...base };
      if (value === undefined) delete environment.METRICS_TOKEN;
      else environment.METRICS_TOKEN = value;

      const result = checkProductionDeploy(environment, 'api');
      expect(result.ok).toBe(false);
      expect(result.issues).toContainEqual({
        code: 'METRICS_TOKEN_REQUIRED',
        name: 'METRICS_TOKEN',
      });
    }
  });

  it('recusa API sem endpoint de metricas e sem limite de storage', () => {
    const disabled = checkProductionDeploy(
      { ...base, METRICS_ENABLED: 'false' },
      'api',
    );
    expect(disabled.issues).toContainEqual({
      code: 'METRICS_ENABLED_REQUIRED',
      name: 'METRICS_ENABLED',
    });

    const missing = { ...base } as Record<string, unknown>;
    delete missing.DATABASE_STORAGE_LIMIT_BYTES;
    expect(checkProductionDeploy(missing, 'api').issues).toContainEqual({
      code: 'DATABASE_STORAGE_LIMIT_REQUIRED',
      name: 'DATABASE_STORAGE_LIMIT_BYTES',
    });
  });

  it('recusa METRICS_TOKEN abaixo de 32 caracteres, inclusive depois do trim', () => {
    // 31 caracteres nem chega a dar erro de autenticacao: quebra a validacao do
    // env no boot. Ja o segundo caso passa pelo schema com 32 caracteres brutos
    // e so encolhe no trim que o runtime aplica — o 404 seria silencioso.
    for (const value of ['a'.repeat(31), `${'a'.repeat(31)} `]) {
      const result = checkProductionDeploy(
        { ...base, METRICS_TOKEN: value },
        'api',
      );

      expect(result.issues).toContainEqual({
        code: 'METRICS_TOKEN_REQUIRED',
        name: 'METRICS_TOKEN',
      });
      expect(JSON.stringify(result)).not.toContain(value.trim());
    }
  });

  it('nao exige METRICS_TOKEN de processos que nao expoem /metrics', () => {
    // O servidor do worker publica apenas live/ready; nenhuma linha dele le o
    // segredo. Exigi-lo ali seria pedir variavel que ninguem consome — mas um
    // valor curto continua invalido, porque derruba a validacao do env no boot.
    const worker: Record<string, unknown> = {
      ...base,
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_TOPOLOGY: 'lanes',
      BACKGROUND_JOBS_WORKER_LANES: 'critical',
      WORKER_HEALTH_ENABLED: 'true',
    };
    delete worker.METRICS_TOKEN;

    expect(checkProductionDeploy(worker, 'worker').issues).not.toContainEqual({
      code: 'METRICS_TOKEN_REQUIRED',
      name: 'METRICS_TOKEN',
    });
    expect(
      checkProductionDeploy(
        { ...worker, METRICS_TOKEN: 'a'.repeat(31) },
        'worker',
      ).issues,
    ).toContainEqual({
      code: 'METRICS_TOKEN_REQUIRED',
      name: 'METRICS_TOKEN',
    });
  });

  it('requires the secret master key only when the Nuvem Fiscal profile is enabled', () => {
    const disabled = checkProductionDeploy(
      { ...base, NUVEM_FISCAL_ENABLED: 'false' },
      'api',
    );
    const enabledWithoutKey = checkProductionDeploy(
      { ...base, NUVEM_FISCAL_ENABLED: 'true' },
      'api',
    );
    const enabledWithKey = checkProductionDeploy(
      {
        ...base,
        NUVEM_FISCAL_ENABLED: 'true',
        SECRETS_MASTER_KEY: '11'.repeat(32),
      },
      'api',
    );

    expect(disabled.issues).not.toContainEqual(
      expect.objectContaining({ name: 'SECRETS_MASTER_KEY' }),
    );
    expect(enabledWithoutKey.issues).toContainEqual({
      code: 'SECRETS_MASTER_KEY_REQUIRED',
      name: 'SECRETS_MASTER_KEY',
    });
    expect(enabledWithKey.issues).not.toContainEqual(
      expect.objectContaining({ name: 'SECRETS_MASTER_KEY' }),
    );
  });

  it('aceita consumer isolado somente com Kafka, topics e Redis realtime', () => {
    expect(
      checkProductionDeploy(
        {
          ...base,
          BACKGROUND_JOBS_ROLE: 'worker',
          BACKGROUND_JOBS_MODE: 'off',
          FLEET_PROCESS_ROLE: 'kafka',
          KAFKA_ENABLED: 'true',
          KAFKA_BROKERS: 'kafka.internal:9092',
          KAFKA_SSL: 'true',
          KAFKA_CONSUMER_ENABLED: 'true',
          KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
          KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
          KAFKA_CONSUMER_TOPICS: 'restaurant.orders.v1',
          KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
          KAFKA_CONSUMER_FROM_BEGINNING: 'false',
          REALTIME_REDIS_EMITTER_ENABLED: 'true',
          WORKER_HEALTH_ENABLED: 'true',
        },
        'consumer',
      ),
    ).toEqual({ ok: true, issues: [] });
  });

  it('rejeita role de frota ausente ou divergente do profile', () => {
    for (const environment of [
      { ...base, FLEET_PROCESS_ROLE: undefined },
      { ...base, FLEET_PROCESS_ROLE: 'critical' },
      { ...base, FLEET_PROCESS_ROLE: 'worker-critical' },
    ]) {
      expect(checkProductionDeploy(environment, 'api').issues).toContainEqual({
        code: 'FLEET_PROCESS_ROLE_INVALID',
        name: 'FLEET_PROCESS_ROLE',
      });
    }

    expect(
      checkProductionDeploy(
        {
          ...base,
          FLEET_PROCESS_ROLE: 'outbound',
          BACKGROUND_JOBS_ROLE: 'worker',
          BACKGROUND_JOBS_TOPOLOGY: 'lanes',
          BACKGROUND_JOBS_WORKER_LANES: 'critical',
          WORKER_HEALTH_ENABLED: 'true',
        },
        'worker',
      ).issues,
    ).toContainEqual({
      code: 'FLEET_PROCESS_ROLE_INVALID',
      name: 'FLEET_PROCESS_ROLE',
    });
  });

  it('PUBLIC_CUSTOMER_LOGIN=true sem captcha reprova a API e NAO reprova worker/consumer (M3, 29/09/2026)', () => {
    // O inventario poe a chave nos cinco servicos; captcha, canal e ref do
    // cofre so existem na API. O preflight dos workers nao pode cair por uma
    // variavel que eles nao usam — foi assim que quatro servicos ficaram seis
    // horas reprovando em 18/09.
    const loginPedido = {
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_PICKUP: 'true',
      PUBLIC_CUSTOMER_LOGIN: 'true',
      CUSTOMER_OTP_CHANNEL: 'whatsapp',
      MESSAGING_PROVIDER_SECRET_REF: 'sealed:v1:bsp-whatsapp',
    };
    const contradicao = {
      code: 'PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED',
      name: 'PUBLIC_CUSTOMER_LOGIN',
    };

    expect(
      checkProductionDeploy({ ...base, ...loginPedido }, 'api').issues,
    ).toContainEqual(contradicao);

    expect(
      checkProductionDeploy(
        {
          ...base,
          ...loginPedido,
          BACKGROUND_JOBS_ROLE: 'worker',
          BACKGROUND_JOBS_TOPOLOGY: 'lanes',
          BACKGROUND_JOBS_WORKER_LANES: 'critical',
          FLEET_PROCESS_ROLE: 'critical',
          WORKER_HEALTH_ENABLED: 'true',
        },
        'worker',
      ).issues,
    ).not.toContainEqual(contradicao);

    expect(
      checkProductionDeploy(
        {
          ...base,
          ...loginPedido,
          BACKGROUND_JOBS_ROLE: 'worker',
          BACKGROUND_JOBS_MODE: 'off',
          FLEET_PROCESS_ROLE: 'kafka',
          KAFKA_ENABLED: 'true',
          KAFKA_BROKERS: 'kafka.internal:9092',
          KAFKA_SSL: 'true',
          KAFKA_CONSUMER_ENABLED: 'true',
          KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
          KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
          KAFKA_CONSUMER_TOPICS: 'restaurant.orders.v1',
          KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
          KAFKA_CONSUMER_FROM_BEGINNING: 'false',
          REALTIME_REDIS_EMITTER_ENABLED: 'true',
          WORKER_HEALTH_ENABLED: 'true',
        },
        'consumer',
      ).issues,
    ).not.toContainEqual(contradicao);

    // Com captcha ativo a API tambem passa: a regra e sobre ONDE cobrar, nao
    // sobre afrouxar o que e cobrado.
    expect(
      checkProductionDeploy(
        {
          ...base,
          ...loginPedido,
          PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
          PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'segredo-do-siteverify',
          PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'chave-publica-do-widget',
          PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'loja.example.com',
        },
        'api',
      ).issues,
    ).not.toContainEqual(contradicao);
  });

  it('falha fechado quando o consumer nao possui allowlist de topics', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'off',
        KAFKA_ENABLED: 'true',
        KAFKA_BROKERS: 'kafka.internal:9092',
        KAFKA_SSL: 'true',
        KAFKA_CONSUMER_ENABLED: 'true',
        KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
        KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
        KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
        KAFKA_CONSUMER_FROM_BEGINNING: 'false',
        REALTIME_REDIS_EMITTER_ENABLED: 'true',
        WORKER_HEALTH_ENABLED: 'true',
      },
      'consumer',
    );

    expect(result.issues).toContainEqual({
      code: 'KAFKA_CONSUMER_TOPICS_INVALID',
      name: 'KAFKA_CONSUMER_TOPICS',
    });
  });

  it('falha fechado quando o heartbeat Kafka nao cabe na sessao', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'off',
        KAFKA_ENABLED: 'true',
        KAFKA_BROKERS: 'kafka.internal:9092',
        KAFKA_SSL: 'true',
        KAFKA_CONSUMER_ENABLED: 'true',
        KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
        KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
        KAFKA_CONSUMER_TOPICS: 'restaurant.orders.v1',
        KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
        KAFKA_CONSUMER_FROM_BEGINNING: 'false',
        KAFKA_CONSUMER_SESSION_TIMEOUT_MS: '6000',
        KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS: '6000',
        REALTIME_REDIS_EMITTER_ENABLED: 'true',
        WORKER_HEALTH_ENABLED: 'true',
      },
      'consumer',
    );

    expect(result.issues).toContainEqual({
      code: 'ENV_SCHEMA_INVALID',
      name: 'KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS',
    });
  });

  it('recusa consumer com limite desconhecido que permitiria DLQ imediato', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'off',
        KAFKA_ENABLED: 'true',
        KAFKA_BROKERS: 'kafka.internal:9092',
        KAFKA_SSL: 'true',
        KAFKA_CONSUMER_ENABLED: 'true',
        KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
        KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
        KAFKA_CONSUMER_TOPICS: 'restaurant.orders.v1',
        KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
        KAFKA_CONSUMER_FROM_BEGINNING: 'false',
        KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT: '1',
        REALTIME_REDIS_EMITTER_ENABLED: 'true',
        WORKER_HEALTH_ENABLED: 'true',
      },
      'consumer',
    );

    expect(result.issues).toContainEqual({
      code: 'ENV_SCHEMA_INVALID',
      name: 'KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT',
    });
  });

  it('requires NODE_ENV production explicitly while still applying production schema', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        NODE_ENV: undefined,
        MFA_ENCRYPTION_KEY: undefined,
      },
      'api',
    );

    expect(result.issues).toEqual(
      expect.arrayContaining([
        { code: 'NODE_ENV_NOT_PRODUCTION', name: 'NODE_ENV' },
        { code: 'ENV_SCHEMA_INVALID', name: 'MFA_ENCRYPTION_KEY' },
      ]),
    );
  });

  it('requires the current MFA key version explicitly', () => {
    const result = checkProductionDeploy(
      { ...base, MFA_ENCRYPTION_KEY_VERSION: undefined },
      'api',
    );

    expect(result.issues).toContainEqual({
      code: 'MFA_ENCRYPTION_KEY_VERSION_REQUIRED',
      name: 'MFA_ENCRYPTION_KEY_VERSION',
    });
  });

  it('rejects reused JWT and MFA rotation secrets', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET,
        MFA_ENCRYPTION_KEY_PREVIOUS: base.MFA_ENCRYPTION_KEY,
        MFA_ENCRYPTION_KEY_PREVIOUS_VERSION: '2',
      },
      'api',
    );

    expect(result.issues).toEqual(
      expect.arrayContaining([
        { code: 'ENV_SCHEMA_INVALID', name: 'JWT_REFRESH_SECRET' },
        {
          code: 'ENV_SCHEMA_INVALID',
          name: 'MFA_ENCRYPTION_KEY_PREVIOUS',
        },
      ]),
    );
  });

  it('requires paired, distinct MFA rotation versions', () => {
    const missingVersion = checkProductionDeploy(
      {
        ...base,
        MFA_ENCRYPTION_KEY_PREVIOUS: 'cd'.repeat(32),
      },
      'api',
    );
    const repeatedVersion = checkProductionDeploy(
      {
        ...base,
        MFA_ENCRYPTION_KEY_PREVIOUS: 'cd'.repeat(32),
        MFA_ENCRYPTION_KEY_PREVIOUS_VERSION: '1',
      },
      'api',
    );

    expect(missingVersion.issues).toContainEqual({
      code: 'ENV_SCHEMA_INVALID',
      name: 'MFA_ENCRYPTION_KEY_PREVIOUS',
    });
    expect(repeatedVersion.issues).toContainEqual({
      code: 'ENV_SCHEMA_INVALID',
      name: 'MFA_ENCRYPTION_KEY_PREVIOUS_VERSION',
    });
  });

  it.each([
    'redis://localhost:6379',
    'redis://127.0.0.1:6379',
    'redis://[::1]:6379',
  ])('rejects a local Redis URL without echoing it', (url) => {
    const result = checkProductionDeploy({ ...base, REDIS_URL: url }, 'api');

    expect(result.issues).toContainEqual({
      code: 'REDIS_ENDPOINT_NOT_REMOTE',
      name: 'REDIS_URL',
    });
    expect(JSON.stringify(result)).not.toContain(url);
  });

  it('accepts a remote REDIS_HOST/REDIS_PORT pair', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        REDIS_URL: undefined,
        REDIS_HOST: 'redis.internal',
        REDIS_PORT: 6380,
      },
      'api',
    );

    expect(result.issues).not.toContainEqual(
      expect.objectContaining({
        code: expect.stringMatching(/^REDIS_/) as unknown,
      }),
    );
  });

  it('accepts URL and host/port together only when equivalent', () => {
    const equivalent = checkProductionDeploy(
      {
        ...base,
        REDIS_HOST: 'REDIS.internal',
        REDIS_PORT: 6379,
      },
      'api',
    );
    const conflict = checkProductionDeploy(
      {
        ...base,
        REDIS_HOST: 'other.internal',
        REDIS_PORT: 6379,
      },
      'api',
    );

    expect(equivalent.issues).not.toContainEqual(
      expect.objectContaining({
        code: expect.stringMatching(/^REDIS_/) as unknown,
      }),
    );
    expect(conflict.issues).toContainEqual({
      code: 'REDIS_ENDPOINT_INVALID',
      name: 'REDIS_HOST',
    });
  });

  it.each([
    {
      values: { REDIS_URL: 'not-a-redis-url' },
      name: 'REDIS_URL',
    },
    {
      values: { REDIS_URL: undefined, REDIS_HOST: 'redis.internal' },
      name: 'REDIS_HOST',
    },
    {
      values: {
        REDIS_URL: undefined,
        REDIS_HOST: 'redis.internal',
        REDIS_PORT: 0,
      },
      name: 'REDIS_PORT',
    },
  ])('rejects invalid Redis configuration without echoing it %#', (input) => {
    const result = checkProductionDeploy({ ...base, ...input.values }, 'api');

    expect(result.issues).toContainEqual({
      code: 'REDIS_ENDPOINT_INVALID',
      name: input.name,
    });
    expect(JSON.stringify(result)).not.toContain('not-a-redis-url');
  });

  it('rejects a local host/port pair', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        REDIS_URL: undefined,
        REDIS_HOST: '127.0.0.1',
        REDIS_PORT: 6379,
      },
      'api',
    );

    expect(result.issues).toContainEqual({
      code: 'REDIS_ENDPOINT_NOT_REMOTE',
      name: 'REDIS_HOST',
    });
  });

  it('requires a Redis endpoint for both production processes', () => {
    const queue = checkProductionDeploy(
      {
        ...base,
        REDIS_URL: undefined,
        REDIS_HOST: undefined,
        REDIS_PORT: undefined,
      },
      'api',
    );
    const disabledApi = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_MODE: 'off',
        REDIS_URL: undefined,
        REDIS_HOST: undefined,
        REDIS_PORT: undefined,
      },
      'api',
    );
    const worker = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
        WORKER_HEALTH_ENABLED: 'true',
        REDIS_URL: undefined,
        REDIS_HOST: undefined,
        REDIS_PORT: undefined,
      },
      'worker',
    );

    for (const result of [queue, disabledApi, worker]) {
      expect(result.issues).toContainEqual({
        code: 'REDIS_ENDPOINT_REQUIRED',
        name: 'REDIS_URL',
      });
    }
  });

  it('enforces dedicated API and worker profiles', () => {
    const invalidApi = checkProductionDeploy(
      { ...base, BACKGROUND_JOBS_ROLE: 'all' },
      'api',
    );
    const invalidWorker = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'auto',
        BACKGROUND_JOBS_MODE: 'auto',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
        WORKER_HEALTH_ENABLED: 'true',
      },
      'worker',
    );

    expect(invalidApi.issues).toContainEqual({
      code: 'DEPLOY_PROFILE_ROLE_INVALID',
      name: 'BACKGROUND_JOBS_ROLE',
    });
    expect(invalidWorker.issues).toEqual(
      expect.arrayContaining([
        {
          code: 'DEPLOY_PROFILE_ROLE_INVALID',
          name: 'BACKGROUND_JOBS_ROLE',
        },
        {
          code: 'DEPLOY_PROFILE_MODE_INVALID',
          name: 'BACKGROUND_JOBS_MODE',
        },
      ]),
    );
  });

  it.each(['auto', 'inline', 'off'])(
    'rejects API mode %s so jobs cannot become silently unavailable',
    (mode) => {
      const result = checkProductionDeploy(
        { ...base, BACKGROUND_JOBS_MODE: mode },
        'api',
      );

      expect(result.issues).toContainEqual({
        code: 'DEPLOY_PROFILE_MODE_INVALID',
        name: 'BACKGROUND_JOBS_MODE',
      });
    },
  );

  it('requires the API role explicitly instead of accepting its default', () => {
    const result = checkProductionDeploy(
      { ...base, BACKGROUND_JOBS_ROLE: 'auto' },
      'api',
    );

    expect(result.issues).toContainEqual({
      code: 'DEPLOY_PROFILE_ROLE_INVALID',
      name: 'BACKGROUND_JOBS_ROLE',
    });
  });

  it('requires brokers for Kafka and effective Kafka for the outbox relay', () => {
    const kafka = checkProductionDeploy(
      { ...base, KAFKA_ENABLED: 'true', KAFKA_BROKERS: undefined },
      'api',
    );
    const outbox = checkProductionDeploy(
      { ...base, OUTBOX_RELAY_ENABLED: 'true' },
      'api',
    );

    expect(kafka.issues).toContainEqual({
      code: 'KAFKA_BROKERS_REQUIRED',
      name: 'KAFKA_BROKERS',
    });
    expect(outbox.issues).toContainEqual({
      code: 'OUTBOX_KAFKA_REQUIRED',
      name: 'KAFKA_ENABLED',
    });
  });

  it('keeps autonomous execution and Initiative rollout paused', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        AUTOPILOT_ENABLED: 'true',
        INITIATIVE_ROLLOUT_ENABLED: 'true',
      },
      'api',
    );

    expect(result.issues).toEqual(
      expect.arrayContaining([
        {
          code: 'AUTOPILOT_ROLLOUT_PAUSED',
          name: 'AUTOPILOT_ENABLED',
        },
        {
          code: 'INITIATIVE_ROLLOUT_PAUSED',
          name: 'INITIATIVE_ROLLOUT_ENABLED',
        },
      ]),
    );
  });

  it('reserves one worker lane for critical operational jobs', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_CONCURRENCY: '3',
        PATTERN_MONITOR_ENABLED: 'true',
        OUTCOME_MONITOR_ENABLED: 'true',
        CONSOLIDATION_MONITOR_ENABLED: 'true',
      },
      'api',
    );

    expect(result.issues).toContainEqual({
      code: 'SINAPSE_QUEUE_CAPACITY_EXCEEDED',
      name: 'BACKGROUND_JOBS_CONCURRENCY',
    });
  });

  it('prints only stable codes and names and exits with 0 or 1', () => {
    const lines: string[] = [];
    const failed = productionDeployPreflightCli(
      ['api'],
      { ...base, REDIS_URL: 'redis://localhost:6379' },
      (line) => lines.push(line),
    );

    expect(failed).toBe(1);
    expect(lines).toEqual([
      JSON.stringify({
        code: 'REDIS_ENDPOINT_NOT_REMOTE',
        name: 'REDIS_URL',
      }),
    ]);
    expect(lines.join('')).not.toContain('localhost');

    lines.length = 0;
    expect(
      productionDeployPreflightCli(['api'], base, (line) => lines.push(line)),
    ).toBe(0);
    expect(lines).toEqual([
      JSON.stringify({
        code: 'PRODUCTION_DEPLOY_PREFLIGHT_OK',
        name: 'api',
      }),
    ]);
  });

  it('never writes secret, URL or size sentinels to CLI output', () => {
    const sentinel = 'DO_NOT_LOG_SENTINEL';
    const lines: string[] = [];

    expect(
      productionDeployPreflightCli(
        ['api'],
        {
          ...base,
          DATABASE_URL: `postgresql://${sentinel}@database.internal/app`,
          REDIS_URL: `rediss://${sentinel}@redis.internal:6379`,
          JWT_ACCESS_SECRET: `${sentinel}${'a'.repeat(32)}`,
          MFA_ISSUER: sentinel,
        },
        (line) => lines.push(line),
      ),
    ).toBe(0);
    expect(lines.join('')).not.toContain(sentinel);
    expect(lines).toEqual([
      JSON.stringify({
        code: 'PRODUCTION_DEPLOY_PREFLIGHT_OK',
        name: 'api',
      }),
    ]);
  });
});
