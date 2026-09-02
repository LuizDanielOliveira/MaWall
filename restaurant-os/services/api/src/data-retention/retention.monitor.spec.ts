import { ConfigService } from '@nestjs/config';
import {
  RETENTION_SCHEDULER_SYSTEM_SCOPE,
  RetentionMonitor,
  classesPurgaveis,
  classesPurgaveisGlobais,
  classesPurgaveisPorTenant,
} from './retention.monitor';
import { RETENTION_RESOURCES } from './retention-policy';
import { retentionPurgeConfirmation } from './retention.service';
import { SYSTEM_SCOPE_ALLOWLIST } from '../database/tenant-context.service';

/**
 * O RELOGIO DA RETENCAO.
 *
 * O motor de retencao existe desde julho e nunca foi chamado por ninguem:
 * `RetentionService` nao aparecia em modulo nenhum do Nest. O TTL de dado
 * pessoal dependia de um humano lembrar de rodar um comando — e um prazo de
 * guarda que depende de alguem lembrar nao e um prazo de guarda.
 *
 * O mesmo padrao ja custou caro neste repositorio: `SubscriptionLifecycle.tick`
 * ficou orfao e a regua de inadimplencia inteira era codigo correto que nunca
 * acontecia. Medido em producao: 15 assinaturas, zero faturas, zero pagamentos.
 *
 * Estas provas cobrem o que um relogio de faxina pode fazer de errado — e a
 * lista e curta e cara: apagar o que nao devia, atravessar um legal hold, ou
 * simplesmente nao acontecer.
 */

function config(overrides: Record<string, string> = {}) {
  return new ConfigService({
    RETENTION_SWEEP_ENABLED: 'true',
    RETENTION_PURGE_ENABLED: 'true',
    ...overrides,
  });
}

function monitor(opcoes: {
  cfg?: ConfigService;
  tenantIds?: string[];
  purge?: jest.Mock;
}) {
  const chamadas: Array<Record<string, unknown>> = [];
  const purge =
    opcoes.purge ??
    jest.fn(async (input: Record<string, unknown>) => {
      chamadas.push(input);
      return {
        report: {},
        deletedByResource: { 'ai-prompt-log': 3 },
        skippedByLegalHold: false,
      };
    });
  const prisma = {
    tenant: {
      findMany: jest.fn(async () =>
        (opcoes.tenantIds ?? ['t-1']).map((id) => ({ id })),
      ),
    },
  };
  const escoposUsados: Array<Record<string, unknown>> = [];
  const tenantContext = {
    runWithSystemScope: jest.fn(
      (request: Record<string, unknown>, cb: () => unknown) => {
        escoposUsados.push(request);
        return cb();
      },
    ),
  };
  const instancia = new RetentionMonitor(
    opcoes.cfg ?? config(),
    prisma as never,
    tenantContext as never,
    { purge } as never,
  );
  return { instancia, purge, prisma, escoposUsados, chamadas };
}

describe('o relogio da retencao', () => {
  /*
   * A CLASSE QUE PODE SER APAGADA VEM DA POLITICA, e nao de uma lista aqui.
   *
   * Uma lista literal sobreviveria a alguem trocar a disposicao de um recurso
   * e esquecer deste arquivo — e o resultado seria a faxina automatica batendo
   * numa classe `ARCHIVE_ONLY` toda noite ou, pior, apagando o que a politica
   * mandou guardar.
   */
  it('so purga classe em que TODO recurso e DELETE', () => {
    const classes = classesPurgaveis();
    expect(classes.length).toBeGreaterThan(0);

    for (const dataClass of classes) {
      const recursos = RETENTION_RESOURCES.filter(
        (recurso) => recurso.dataClass === dataClass,
      );
      expect(recursos.length).toBeGreaterThan(0);
      for (const recurso of recursos) {
        expect(recurso.disposition).toBe('DELETE');
      }
    }
  });

  it('nunca inclui AUDIT — a trilha existe para nao poder ser apagada', () => {
    expect(classesPurgaveis()).not.toContain('AUDIT');
    expect(classesPurgaveis()).not.toContain('COMMERCIAL_LEDGER');
  });

  it('nao inclui classe MISTA, mesmo tendo recurso DELETE dentro', () => {
    /*
     * `AI_RAW` tem um recurso `DELETE` e outro `ARCHIVE_ONLY`. `purge()` recusa
     * a classe inteira nesse caso, e a recusa e a certa: classe mista significa
     * que alguem ainda nao decidiu o que fazer com parte dela.
     */
    const mistas = ['AI_RAW'] as const;
    for (const dataClass of mistas) {
      const recursos = RETENTION_RESOURCES.filter(
        (r) => r.dataClass === dataClass,
      );
      const temMistura = recursos.some((r) => r.disposition !== 'DELETE');
      if (temMistura) expect(classesPurgaveis()).not.toContain(dataClass);
    }
  });

  it('as duas chaves estao em serie: sem purga habilitada, nao varre', async () => {
    /*
     * `RETENTION_PURGE_ENABLED` e a mesma trava que `purge()` cobra de qualquer
     * chamador. Sem conferi-la aqui, cada passagem viraria uma excecao por
     * tenant e por classe, todo dia, enterrando qualquer sinal real de log.
     */
    const { instancia, purge, prisma } = monitor({
      cfg: config({ RETENTION_PURGE_ENABLED: 'false' }),
    });
    const relatorio = await instancia.tick();

    expect(purge).not.toHaveBeenCalled();
    expect(prisma.tenant.findMany).not.toHaveBeenCalled();
    expect(relatorio.purges).toBe(0);
  });

  it('nao varre com o proprio relogio desligado', async () => {
    const { instancia, purge } = monitor({
      cfg: config({ RETENTION_SWEEP_ENABLED: 'false' }),
    });
    await instancia.tick();
    expect(purge).not.toHaveBeenCalled();
  });

  it('varre todo tenant, com a confirmacao DERIVADA do escopo', async () => {
    const { instancia, chamadas } = monitor({ tenantIds: ['t-1', 't-2'] });
    const relatorio = await instancia.tick();

    const porTenant = classesPurgaveisPorTenant();
    const globais = classesPurgaveisGlobais();
    expect(relatorio.tenants).toBe(2);

    /*
     * A classe global e NOMEADA aqui de proposito. Sem este pino, todas as
     * contas abaixo sairiam da mesma derivacao que elas verificam: apagar o
     * `scope: 'GLOBAL'` da politica esvaziaria `globais`, jogaria a classe no
     * laco de tenants e o teste continuaria verde consigo mesmo.
     */
    expect(globais).toEqual(['PERSONAL_PROSPECT']);
    expect(porTenant).not.toContain('PERSONAL_PROSPECT');

    /*
     * O CONTRATO DOS DOIS LACOS (30/08/2026): classe de tenant e varrida uma
     * vez POR CONTA; classe global, UMA VEZ. Se a global entrasse no laco de
     * tenants, ela seria apagada na primeira conta da ordem alfabetica e o
     * `RetentionRun` daquela conta creditaria linhas que nunca foram dela.
     */
    expect(chamadas).toHaveLength(2 * porTenant.length + globais.length);

    const globaisChamadas = chamadas.filter(
      (chamada) => chamada.tenantId === null,
    );
    expect(globaisChamadas).toHaveLength(globais.length);
    expect(globaisChamadas.map((chamada) => chamada.dataClass)).toEqual(
      globais,
    );
    // Nenhuma classe global aparece com tenant, e nenhuma de tenant sem ele.
    for (const chamada of chamadas) {
      const ehGlobal = globais.includes(chamada.dataClass as never);
      expect(chamada.tenantId === null).toBe(ehGlobal);
    }

    for (const chamada of chamadas) {
      /*
       * A confirmacao existe para uma purga nunca acertar escopo diferente do
       * que o chamador enxergou. Deriva-la do mesmo par (tenant, classe) que
       * acabou de ser escolhido preserva a propriedade sem transformar o
       * relogio num portador de senha.
       */
      expect(chamada.confirmation).toBe(
        retentionPurgeConfirmation(
          { tenantId: chamada.tenantId as string | null, branchId: null },
          chamada.dataClass as never,
        ),
      );
      // Sem filial: o prazo de guarda e do TENANT.
      expect(chamada.branchId).toBeNull();
      expect(chamada.purgeEnabled).toBe(true);
    }
  });

  it('registra o legal hold em vez de contornar', async () => {
    /*
     * `purge()` ja recusa sozinho. O que esta prova cobra e o relogio nao
     * SILENCIAR a recusa: um hold que bloqueia sem deixar rastro vira, meses
     * depois, "a retencao esta rodando?" sem resposta.
     */
    const purge = jest.fn(async () => ({
      report: {},
      deletedByResource: { 'ai-prompt-log': 999 },
      skippedByLegalHold: true,
    }));
    const { instancia } = monitor({ purge });
    const relatorio = await instancia.tick();

    expect(relatorio.blockedByHold).toBe(classesPurgaveis().length);
    // E NADA foi contado como apagado, mesmo com o provedor devolvendo numeros.
    expect(relatorio.deleted).toBe(0);
  });

  it('um tenant que falha nao impede os outros', async () => {
    /*
     * Sem isto, um unico tenant com lock ocupado ou timeout deixaria todos os
     * seguintes na ordem alfabetica sem varredura — e a falha seria silenciosa
     * para eles, porque o log falaria de um tenant so.
     */
    const purge = jest.fn(async (input: { tenantId: string | null }) => {
      if (input.tenantId === 't-1') throw new Error('lock ocupado');
      return {
        report: {},
        deletedByResource: { 'ai-prompt-log': 2 },
        skippedByLegalHold: false,
      };
    });
    const { instancia } = monitor({ tenantIds: ['t-1', 't-2'], purge });
    const relatorio = await instancia.tick();

    const porTenant = classesPurgaveisPorTenant();
    const globais = classesPurgaveisGlobais();
    expect(relatorio.failures).toBe(porTenant.length);
    // O tenant que falhou nao leva a varredura GLOBAL junto: ela vem depois e
    // nao depende de conta nenhuma.
    expect(relatorio.deleted).toBe(2 * (porTenant.length + globais.length));
  });

  it('a queda da varredura GLOBAL nao derruba a das contas', async () => {
    /*
     * O espelho do caso acima, e ele importa por um motivo proprio: a purga
     * global roda por ULTIMO, entao uma excecao dela cairia depois de todo o
     * trabalho util. Sem o `try` do segundo laco, ela transformaria uma
     * varredura inteira bem-sucedida numa passagem marcada como falha.
     */
    const purge = jest.fn((input: { tenantId: string | null }) =>
      input.tenantId === null
        ? Promise.reject(new Error('trava global ocupada'))
        : Promise.resolve({
            report: {},
            deletedByResource: { 'ai-prompt-log': 3 },
            skippedByLegalHold: false,
          }),
    );
    const { instancia } = monitor({ tenantIds: ['t-1', 't-2'], purge });
    const relatorio = await instancia.tick();

    expect(relatorio.failures).toBe(classesPurgaveisGlobais().length);
    expect(relatorio.deleted).toBe(3 * 2 * classesPurgaveisPorTenant().length);
  });

  it('nao roda duas varreduras sobrepostas', async () => {
    /*
     * A purga roda em `Serializable`. A sobreposicao nao apagaria nada a mais
     * — ela e idempotente por natureza —, mas dobraria a pressao no banco
     * exatamente quando ele ja esta lento, que e como uma lentidao vira queda.
     */
    /*
     * UMA tranca compartilhada, e nao um resolver por chamada: a varredura faz
     * uma purga por classe, e guardar so o ultimo resolver deixaria as
     * anteriores penduradas para sempre — o teste travaria por um defeito
     * DELE, nao do codigo.
     */
    let abrirTranca = () => {};
    const tranca = new Promise<void>((resolve) => {
      abrirTranca = resolve;
    });
    const purge = jest.fn(async () => {
      await tranca;
      return {
        report: {},
        deletedByResource: {},
        skippedByLegalHold: false,
      };
    });
    const { instancia } = monitor({ purge });

    // A primeira fica presa na tranca; `running` ja e true, porque `tick()`
    // o marca ANTES do primeiro await.
    const primeira = instancia.tick();
    const segunda = await instancia.tick();
    expect(segunda.purges).toBe(0);
    expect(segunda.tenants).toBe(0);

    abrirTranca();
    await primeira;
    // A primeira varredura completou por inteiro; a segunda nao chamou nada.
    expect(purge).toHaveBeenCalledTimes(classesPurgaveis().length);
  });

  it('o escopo de sistema do relogio esta na allowlist', () => {
    /*
     * A varredura atravessa TODOS os tenants, e sob `TENANT_GUARD_MODE=enforce`
     * uma leitura sem tenant e recusada. Sem esta entrada, o relogio subiria e
     * falharia na primeira passagem — em producao, de madrugada.
     */
    const donos = SYSTEM_SCOPE_ALLOWLIST[RETENTION_SCHEDULER_SYSTEM_SCOPE.name];
    expect(donos).toContain(RETENTION_SCHEDULER_SYSTEM_SCOPE.owner);
    // Owner PROPRIO, e nao o do CLI: a auditoria de escopo precisa distinguir
    // "um humano rodou um comando" de "o relogio passou".
    expect(RETENTION_SCHEDULER_SYSTEM_SCOPE.owner).not.toBe(
      'RetentionCli.main',
    );
    expect(
      RETENTION_SCHEDULER_SYSTEM_SCOPE.reason.trim().length,
    ).toBeGreaterThanOrEqual(12);
  });

  it('toda leitura da varredura acontece dentro do escopo declarado', async () => {
    const { instancia, escoposUsados } = monitor({ tenantIds: ['t-1'] });
    await instancia.tick();

    expect(escoposUsados.length).toBeGreaterThan(0);
    for (const escopo of escoposUsados) {
      expect(escopo.name).toBe(RETENTION_SCHEDULER_SYSTEM_SCOPE.name);
      expect(escopo.owner).toBe(RETENTION_SCHEDULER_SYSTEM_SCOPE.owner);
    }
  });
});

/**
 * A PRIMEIRA VARREDURA ACONTECE NO BOOT — 02/09/2026.
 *
 * Ate aqui `onModuleInit` so agendava a primeira passagem para DEPOIS de um
 * intervalo inteiro (24 h por padrao). Um processo que reinicia antes disso —
 * deploy diario, OOM, rollout de Railway — zera o contador, e a purga pode
 * nunca acontecer: o relogio existia, estava ligado, e nao batia. A auditoria
 * (LGPD-01) registrou exatamente isso como causa da retencao "que nao roda".
 *
 * O contrato novo: com as duas flags ligadas, a primeira varredura acontece
 * pouco depois do boot (atraso base + jitter curto), e so entao o intervalo
 * cheio passa a valer. As flags continuam nascendo `false`; ligar e ato do
 * dono.
 */
describe('a primeira varredura acontece no boot', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('um restart antes do intervalo NAO adia a purga para sempre', async () => {
    /*
     * O teste que reproduz LGPD-01: intervalo de 5 s, e o processo "vive"
     * 4,999 s. No codigo antigo nenhuma purga teria acontecido nesse tempo —
     * e um processo que reinicia a cada 4,999 s nunca purgaria nada.
     */
    const { instancia, purge } = monitor({
      cfg: config({
        RETENTION_SWEEP_INTERVAL_MS: '5000',
        RETENTION_SWEEP_BOOT_DELAY_MS: '1000',
        RETENTION_SWEEP_BOOT_JITTER_MS: '0',
      }),
    });
    instancia.onModuleInit();
    await jest.advanceTimersByTimeAsync(4_999);
    expect(purge).toHaveBeenCalled();
    instancia.onModuleDestroy();
  });

  it('respeita o atraso base: nada antes dele, tudo logo depois', async () => {
    const { instancia, purge } = monitor({
      cfg: config({
        RETENTION_SWEEP_BOOT_DELAY_MS: '1000',
        RETENTION_SWEEP_BOOT_JITTER_MS: '0',
      }),
    });
    instancia.onModuleInit();
    await jest.advanceTimersByTimeAsync(999);
    expect(purge).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(purge).toHaveBeenCalledTimes(classesPurgaveis().length);
    instancia.onModuleDestroy();
  });

  it('o jitter fica dentro do teto declarado', async () => {
    /*
     * Varias replicas sobem juntas num deploy; o jitter espalha as varreduras
     * para nao disputarem o mesmo tenant ao mesmo tempo. Ele NUNCA antecipa o
     * atraso base e NUNCA passa do teto — senao viraria um segundo intervalo.
     */
    const { instancia, purge } = monitor({
      cfg: config({
        RETENTION_SWEEP_BOOT_DELAY_MS: '1000',
        RETENTION_SWEEP_BOOT_JITTER_MS: '500',
      }),
    });
    instancia.onModuleInit();
    await jest.advanceTimersByTimeAsync(999);
    expect(purge).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(501);
    expect(purge).toHaveBeenCalledTimes(classesPurgaveis().length);
    instancia.onModuleDestroy();
  });

  it('depois da varredura de boot, a proxima espera o intervalo cheio', async () => {
    const { instancia, purge } = monitor({
      cfg: config({
        RETENTION_SWEEP_INTERVAL_MS: '5000',
        RETENTION_SWEEP_BOOT_DELAY_MS: '1000',
        RETENTION_SWEEP_BOOT_JITTER_MS: '0',
      }),
    });
    instancia.onModuleInit();
    await jest.advanceTimersByTimeAsync(1_000);
    const porVarredura = classesPurgaveis().length;
    expect(purge).toHaveBeenCalledTimes(porVarredura);
    // 1.000 + 4.999: o intervalo ainda nao fechou.
    await jest.advanceTimersByTimeAsync(4_999);
    expect(purge).toHaveBeenCalledTimes(porVarredura);
    await jest.advanceTimersByTimeAsync(1);
    expect(purge).toHaveBeenCalledTimes(2 * porVarredura);
    instancia.onModuleDestroy();
  });

  it('com o relogio desligado, o boot nao agenda nada', async () => {
    /*
     * A varredura de boot NAO e uma terceira chave: ela obedece as mesmas duas
     * flags em serie. Sem elas, nem uma passagem — ligar e decisao do dono.
     */
    const { instancia, purge, prisma } = monitor({
      cfg: config({
        RETENTION_SWEEP_ENABLED: 'false',
        RETENTION_SWEEP_BOOT_DELAY_MS: '0',
        RETENTION_SWEEP_BOOT_JITTER_MS: '0',
      }),
    });
    instancia.onModuleInit();
    await jest.advanceTimersByTimeAsync(60 * 60_000);
    expect(purge).not.toHaveBeenCalled();
    expect(prisma.tenant.findMany).not.toHaveBeenCalled();
    instancia.onModuleDestroy();
  });

  it('o encerramento do modulo cancela a varredura de boot pendente', async () => {
    /*
     * Um processo que recebe SIGTERM 5 s depois de subir nao pode deixar uma
     * purga disparar no meio do desligamento — o graceful shutdown fecha o
     * pool e a varredura morreria pela metade, com `RetentionRun` aberto.
     */
    const { instancia, purge } = monitor({
      cfg: config({
        RETENTION_SWEEP_BOOT_DELAY_MS: '1000',
        RETENTION_SWEEP_BOOT_JITTER_MS: '0',
      }),
    });
    instancia.onModuleInit();
    instancia.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(purge).not.toHaveBeenCalled();
  });
});
