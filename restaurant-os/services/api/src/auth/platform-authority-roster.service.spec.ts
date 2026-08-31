import { Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PlatformAuthorityRosterService } from './platform-authority-roster.service';

/**
 * O CENSO DA AUTORIDADE — as provas.
 *
 * Enderecos de teste usam o TLD reservado `.test` (RFC 2606). Nenhum endereco
 * real aparece aqui, e a ultima prova deste arquivo existe para garantir que
 * nenhum endereco chegue ao log tambem em producao.
 */

/*
 * As partes locais sao TOKENS UNICOS de proposito. A prova "nenhum endereco
 * chega ao log" compara substrings, e um fixture chamado `dono@` casaria com a
 * palavra "dono" que aparece legitimamente na prosa dos avisos — um alarme
 * falso que empurraria a proxima pessoa a afrouxar justamente a prova que
 * importa. Token improvavel mantem a prova estrita e sem ruido.
 */
const DONO = 'titular-fixture-9f2a@exemplo.test';
const TEMPORARIO = 'consultor-fixture-4b7c@exemplo.test';
const AGORA = new Date('2026-08-30T12:00:00.000Z');

/** ConfigService reduzido ao que o servico realmente consulta. */
function configFake(values: Record<string, unknown>): ConfigService {
  return {
    get: (key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
  } as unknown as ConfigService;
}

function rosterFor(
  lista: string | undefined,
  extras: Record<string, unknown> = {},
) {
  return new PlatformAuthorityRosterService(
    configFake({ SUPER_ADMIN_EMAILS: lista, ...extras }),
  );
}

/** Captura o que foi para o log sem depender do formato das frases. */
function captureLogs() {
  const warns: string[] = [];
  const logs: string[] = [];
  const warnSpy = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation((message: unknown) => {
      warns.push(String(message));
    });
  const logSpy = jest
    .spyOn(Logger.prototype, 'log')
    .mockImplementation((message: unknown) => {
      logs.push(String(message));
    });
  return {
    warns,
    logs,
    restore: () => {
      warnSpy.mockRestore();
      logSpy.mockRestore();
    },
  };
}

describe('censo da autoridade de plataforma', () => {
  let captured: ReturnType<typeof captureLogs>;

  beforeEach(() => {
    captured = captureLogs();
  });

  afterEach(() => {
    captured.restore();
  });

  it('conta a lista sem avisar nada quando ela esta saudavel', () => {
    const censo = rosterFor(`${DONO}, ${TEMPORARIO}|2026-12-31`).announce(
      AGORA,
    );

    expect(censo.total).toBe(2);
    expect(censo.perpetual).toBe(1);
    expect(censo.active).toBe(1);
    expect(captured.warns).toEqual([]);
    expect(captured.logs).toHaveLength(1);
  });

  it('GRITA quando a lista esta vazia — as rotas de plataforma ficam sem dono', () => {
    const censo = rosterFor(undefined).announce(AGORA);

    expect(censo.total).toBe(0);
    expect(captured.warns).toHaveLength(1);
    expect(captured.warns[0]).toContain('NINGUEM');
  });

  it('GRITA quando um prazo e ilegivel, porque ele NAO esta sendo aplicado', () => {
    /*
     * O defeito que este aviso impede: a linha `alguem@x|2026-13-45` parece
     * limitada e nao esta — ela vale como perpetua (falhar fechado trancaria o
     * dono para fora). Sem o grito, essa diferenca entre o que esta escrito e o
     * que vale seria invisivel ate uma auditoria.
     */
    const censo = rosterFor(`${DONO}, ${TEMPORARIO}|2026-13-45`).announce(
      AGORA,
    );

    expect(censo.malformed).toBe(1);
    expect(captured.warns.join(' ')).toContain('ILEGIVEL');
  });

  it('avisa ANTES de vencer, dentro da janela configurada', () => {
    const dentro = rosterFor(`${TEMPORARIO}|2026-09-05`).announce(AGORA);
    expect(dentro.expiringSoon).toBe(1);
    expect(captured.warns.join(' ')).toContain('vencem nos proximos');

    captured.restore();
    captured = captureLogs();

    // Mesma lista, janela curta: ainda nao e hora de avisar.
    const fora = rosterFor(`${TEMPORARIO}|2026-09-05`, {
      SUPER_ADMIN_EXPIRY_WARNING_DAYS: 2,
    }).announce(AGORA);
    expect(fora.expiringSoon).toBe(0);
    expect(captured.warns).toEqual([]);
  });

  it('avisa que concessao vencida continua escrita, poluindo a lista', () => {
    const censo = rosterFor(`${DONO}, ${TEMPORARIO}|2026-08-01`).announce(
      AGORA,
    );

    expect(censo.expired).toBe(1);
    expect(captured.warns.join(' ')).toContain('JA vencida');
  });

  it('janela invalida cai no padrao em vez de quebrar o boot', () => {
    for (const invalida of [0, -5, Number.NaN, 'trinta', '']) {
      captured.restore();
      captured = captureLogs();
      const censo = rosterFor(`${TEMPORARIO}|2026-09-05`, {
        SUPER_ADMIN_EXPIRY_WARNING_DAYS: invalida,
      }).announce(AGORA);
      expect(censo.expiringSoon).toBe(1);
    }
  });

  it('janela vinda como STRING funciona — que e como producao a entrega', () => {
    /*
     * O defeito que esta prova existe para impedir, e que passou despercebido
     * na primeira escrita deste servico.
     *
     * `SUPER_ADMIN_EXPIRY_WARNING_DAYS` nao esta declarada em `env.schema.ts`, e
     * `validateEnv` devolve `parsed.data` de um objeto zod — que ESTRIPA chave
     * nao declarada. Entao ela so chega pelo fallback do ConfigService para
     * `process.env`, que entrega STRING. Com `get<number>` e sem conversao,
     * `Number.isFinite('2')` e `false` e TODO valor configurado cairia
     * silenciosamente no padrao de 14: o painel diria 30, o log diria 14, e
     * nada ficaria vermelho.
     */
    const fora = rosterFor(`${TEMPORARIO}|2026-09-05`, {
      SUPER_ADMIN_EXPIRY_WARNING_DAYS: '2',
    }).announce(AGORA);
    expect(fora.expiringSoon).toBe(0);

    captured.restore();
    captured = captureLogs();

    const dentro = rosterFor(`${TEMPORARIO}|2026-09-05`, {
      SUPER_ADMIN_EXPIRY_WARNING_DAYS: '30',
    }).announce(AGORA);
    expect(dentro.expiringSoon).toBe(1);
    // E o numero configurado chega ao texto, em vez do padrao silencioso.
    expect(captured.warns.join(' ')).toContain('30 dia(s)');
  });
});

describe('o censo nao pode derrubar a API nem vazar endereco', () => {
  it('NUNCA lanca — nem com lista absurda', () => {
    /*
     * Se este arquivo pudesse lancar no `onModuleInit`, uma data mal digitada
     * impediria a API de subir: o mecanismo criado para proteger o dono viraria
     * a parede que o desenho inteiro existe para nao construir.
     */
    const captured = captureLogs();
    try {
      for (const lista of [
        undefined,
        '',
        ',,,',
        '|||',
        `${DONO}|`,
        `|2026-01-01`,
        `${DONO}|2026-13-45|extra|coisa`,
        '@'.repeat(5000),
      ]) {
        expect(() => rosterFor(lista).announce(AGORA)).not.toThrow();
      }
    } finally {
      captured.restore();
    }
  });

  it('NENHUM endereco chega ao log — nem em log, nem em warn', () => {
    const captured = captureLogs();
    try {
      rosterFor(`${DONO}, ${TEMPORARIO}|2026-13-45`).announce(AGORA);
    } finally {
      captured.restore();
    }

    const tudo = [...captured.logs, ...captured.warns].join('\n');
    expect(tudo.length).toBeGreaterThan(0);
    for (const endereco of [DONO, TEMPORARIO]) {
      expect(tudo).not.toContain(endereco);
      expect(tudo).not.toContain(endereco.split('@')[0]);
    }
    // Nem sequer um `@` solto: nenhuma forma de endereco atravessa.
    expect(tudo).not.toContain('@');
  });
});

describe('o censo esta LIGADO — nao e folha morta', () => {
  it('esta registrado como provider no AuthModule', () => {
    /*
     * Um servico com `onModuleInit` que ninguem registra nunca roda: o arquivo
     * existe, este spec passa, e o aviso prometido jamais aparece no log de
     * producao. Esta prova le o modulo para que a ligacao nao possa ser
     * desfeita em silencio.
     */
    const modulo = readFileSync(join(__dirname, 'auth.module.ts'), 'utf8');

    expect(modulo).toContain('PlatformAuthorityRosterService');
    expect(modulo).toMatch(
      /providers:\s*\[[^\]]*PlatformAuthorityRosterService/s,
    );
  });

  it('o Nest CONSEGUE construir este provider — grafo de injecao provado', async () => {
    /*
     * CAMINHO DIRIGIDO, porque `grafo-de-injecao.spec.ts` monta o AppModule
     * inteiro e nao termina sob a carga de varias frentes rodando juntas.
     *
     * O que precisa ser provado e estreito: este provider e NOVO no AuthModule,
     * e sua unica dependencia e `ConfigService`. Se ela nao resolvesse, a API
     * subiria e morreria no boot — a falha de DI que ja derrubou 5 servicos sem
     * log neste repositorio. Entao aqui o Nest constroi o provider de verdade,
     * resolve a dependencia de verdade e dispara o ciclo de vida de verdade.
     */
    const captured = captureLogs();
    try {
      const moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ],
        providers: [PlatformAuthorityRosterService],
      }).compile();

      const resolvido = moduleRef.get(PlatformAuthorityRosterService);
      expect(resolvido).toBeInstanceOf(PlatformAuthorityRosterService);

      // `init()` dispara onModuleInit: o censo acontece sem ninguem chamar.
      await moduleRef.init();
      expect(captured.logs.length).toBeGreaterThanOrEqual(1);

      await moduleRef.close();
    } finally {
      captured.restore();
    }
  });

  it('implementa onModuleInit, que e o que faz o censo acontecer sozinho', () => {
    const captured = captureLogs();
    try {
      const roster = rosterFor(`${DONO}`);
      expect(typeof roster.onModuleInit).toBe('function');
      roster.onModuleInit();
      expect(captured.logs).toHaveLength(1);
    } finally {
      captured.restore();
    }
  });
});
