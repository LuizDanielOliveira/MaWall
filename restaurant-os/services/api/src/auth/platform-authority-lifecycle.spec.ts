import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { ExecutionContext } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TenantContextService } from '../database/tenant-context.service';
import { SuperAdminGuard } from './guards/super-admin.guard';
import {
  isPlatformAccountEmail,
  isSuperAdminEmail,
  parseSuperAdminEmails,
  parseSuperAdminGrants,
  superAdminRosterCensus,
} from './super-admin';

/**
 * CICLO DE VIDA DA AUTORIDADE MAIS ALTA — as provas.
 *
 * NENHUM ENDERECO REAL APARECE AQUI. Todos os e-mails abaixo usam o TLD
 * reservado `.test` (RFC 2606), que nao resolve e nao pertence a ninguem. A
 * existencia da lista de producao so e provada por CONTAGEM, nunca por valor —
 * a mesma regra que `superAdminRosterCensus` aplica no codigo.
 */

/** Endereços de teste. `.test` e reservado e nao resolve — RFC 2606. */
const DONO = 'dono@exemplo.test';
const TEMPORARIO = 'consultor@exemplo.test';
const FORA = 'ninguem@exemplo.test';

const AGORA = new Date('2026-08-30T12:00:00.000Z');

describe('lista de super-admin: compatibilidade literal com o que existe hoje', () => {
  /*
   * A PROVA QUE PROTEGE O DONO. Toda a variavel de producao e hoje uma lista
   * simples, sem `|` e sem data. Se qualquer coisa neste arquivo mudasse o
   * significado dessa forma, o dono perderia a plataforma no proximo deploy.
   */
  it('lista simples continua sendo lida exatamente como antes', () => {
    const lista = `${DONO}, ${TEMPORARIO}`;

    expect(parseSuperAdminEmails(lista)).toEqual([DONO, TEMPORARIO]);
    expect(isSuperAdminEmail(DONO, lista)).toBe(true);
    expect(isSuperAdminEmail(TEMPORARIO, lista)).toBe(true);
    expect(isSuperAdminEmail(FORA, lista)).toBe(false);
  });

  it('normalizacao antiga preservada: espacos, caixa e entradas vazias', () => {
    const lista = `  ${DONO.toUpperCase()} , , ${TEMPORARIO}  `;

    expect(parseSuperAdminEmails(lista)).toEqual([DONO, TEMPORARIO]);
    expect(isSuperAdminEmail(DONO, lista)).toBe(true);
  });

  it('lista ausente ou vazia nao concede nada', () => {
    expect(parseSuperAdminEmails(undefined)).toEqual([]);
    expect(isSuperAdminEmail(DONO, undefined)).toBe(false);
    expect(isSuperAdminEmail(DONO, '')).toBe(false);
    expect(isSuperAdminEmail(null, `${DONO}`)).toBe(false);
    expect(isSuperAdminEmail(undefined, `${DONO}`)).toBe(false);
  });
});

describe('prazo: a concessao que vence sozinha', () => {
  it('entrada SEM data vale para sempre — o caso do dono', () => {
    const lista = `${DONO}`;
    const daquiADezAnos = new Date('2036-08-30T12:00:00.000Z');

    const [concessao] = parseSuperAdminGrants(lista);
    expect(concessao.expiresAt).toBeNull();
    expect(isSuperAdminEmail(DONO, lista, daquiADezAnos)).toBe(true);
  });

  it('entrada com data no futuro concede; passada a data, nao concede mais', () => {
    const lista = `${DONO}, ${TEMPORARIO}|2026-09-15`;

    const antes = new Date('2026-09-15T23:59:59.000Z');
    const depois = new Date('2026-09-16T00:00:01.000Z');

    expect(isSuperAdminEmail(TEMPORARIO, lista, antes)).toBe(true);
    expect(isSuperAdminEmail(TEMPORARIO, lista, depois)).toBe(false);

    // E o dono atravessa o vencimento do outro sem ser tocado.
    expect(isSuperAdminEmail(DONO, lista, depois)).toBe(true);
  });

  it('data pura vale o DIA INTEIRO, e nao ate a meia-noite', () => {
    /*
     * O defeito que esta prova existe para impedir: ler `2026-09-15` como
     * `2026-09-15T00:00:00Z` faria a concessao morrer no comeco do dia que o
     * operador escreveu como valido. Quem digita "ate dia 15" trabalha no 15.
     */
    const lista = `${TEMPORARIO}|2026-09-15`;
    const meioDiaDoUltimoDia = new Date('2026-09-15T12:00:00.000Z');

    expect(isSuperAdminEmail(TEMPORARIO, lista, meioDiaDoUltimoDia)).toBe(true);
  });

  it('instante ISO completo tambem e aceito', () => {
    const lista = `${TEMPORARIO}|2026-09-15T18:00:00.000Z`;

    expect(
      isSuperAdminEmail(TEMPORARIO, lista, new Date('2026-09-15T17:59:00Z')),
    ).toBe(true);
    expect(
      isSuperAdminEmail(TEMPORARIO, lista, new Date('2026-09-15T18:00:01Z')),
    ).toBe(false);
  });

  it('e-mail duplicado funde na concessao MAIS PERMISSIVA', () => {
    // Escorregao de operador, nao ataque: quem edita a variavel nao precisa de
    // truque para se conceder poder. O desempate que nao tranca ninguem.
    const comPerpetua = `${TEMPORARIO}|2026-09-15, ${TEMPORARIO}`;
    const duasDatas = `${TEMPORARIO}|2026-09-15, ${TEMPORARIO}|2026-12-31`;
    const depois = new Date('2026-10-01T00:00:00.000Z');

    expect(parseSuperAdminGrants(comPerpetua)).toHaveLength(1);
    expect(isSuperAdminEmail(TEMPORARIO, comPerpetua, depois)).toBe(true);
    expect(isSuperAdminEmail(TEMPORARIO, duasDatas, depois)).toBe(true);
  });
});

describe('prazo ilegivel FALHA ABERTO, e nunca em silencio', () => {
  /*
   * A decisao defendida em `readInstant`: entre "o dono descobre as tres da
   * manha que um erro de digitacao o trancou para fora" e "um prazo deixou de
   * ser aplicado", so o segundo e recuperavel.
   */
  it.each(['2026-13-45', 'amanha', '15/09/2026', '2026-02-30', ''])(
    'prazo %p nao tranca ninguem para fora',
    (prazo) => {
      const lista = `${DONO}|${prazo}`;
      const daquiAUmSeculo = new Date('2126-01-01T00:00:00.000Z');

      expect(isSuperAdminEmail(DONO, lista, daquiAUmSeculo)).toBe(true);
    },
  );

  it('mas o prazo ilegivel fica MARCADO para poder ser gritado', () => {
    const lista = `${DONO}, ${TEMPORARIO}|2026-13-45`;

    const censo = superAdminRosterCensus(lista, AGORA);
    expect(censo.malformed).toBe(1);

    const ilegivel = parseSuperAdminGrants(lista).find(
      (concessao) => concessao.malformedExpiry,
    );
    expect(ilegivel?.email).toBe(TEMPORARIO);
    expect(ilegivel?.expiresAt).toBeNull();
  });

  it('data que o Date.UTC NORMALIZARIA e recusada, nao esticada', () => {
    // `Date.UTC(2026, 12, 45)` nao explode: vira 2027. Sem a conferencia de
    // volta, `2026-13-45` viraria uma concessao valida ate o ano seguinte —
    // um prazo ESTENDIDO por um erro de digitacao, que e o pior dos mundos.
    const [concessao] = parseSuperAdminGrants(`${TEMPORARIO}|2026-13-45`);

    expect(concessao.malformedExpiry).toBe(true);
    expect(concessao.expiresAt).toBeNull();
  });
});

describe('as duas perguntas que eram uma so', () => {
  /*
   * O defeito que esta secao impede e o mais perigoso do desenho inteiro: se o
   * vencimento estreitasse TAMBEM a pergunta "e conta de plataforma?", a conta
   * de um super-admin recem-vencido viraria alvo legitimo de impersonacao e de
   * troca de senha. O prazo, criado para REDUZIR poder, teria aberto um
   * caminho de escalonamento que nao existia antes.
   */
  const lista = `${DONO}, ${TEMPORARIO}|2026-09-15`;
  const depoisDoVencimento = new Date('2026-10-01T00:00:00.000Z');

  it('vencido PERDE a autoridade de agir', () => {
    expect(isSuperAdminEmail(TEMPORARIO, lista, depoisDoVencimento)).toBe(
      false,
    );
  });

  it('vencido CONTINUA sendo conta de plataforma, protegida de tomada', () => {
    expect(isPlatformAccountEmail(TEMPORARIO, lista)).toBe(true);
    expect(isPlatformAccountEmail(DONO, lista)).toBe(true);
  });

  it('quem nunca esteve na lista nao ganha protecao', () => {
    expect(isPlatformAccountEmail(FORA, lista)).toBe(false);
    expect(isPlatformAccountEmail(null, lista)).toBe(false);
  });

  it('a protecao e cega ao relogio — nenhum instante a desliga', () => {
    /*
     * A autoridade so conhece um limite SUPERIOR: a concessao nasce no momento
     * em que alguem a escreve na variavel, entao "antes do prazo" e sempre
     * dentro dela. Quem quiser adiar o inicio de uma concessao nao a escreve
     * ainda — nao existe, e nao deve existir, `validoAPartirDe` numa variavel
     * que o dono edita a mao durante um incidente.
     */
    const antesDoPrazo = new Date('2026-01-01T00:00:00.000Z');
    const muitoDepois = new Date('2126-01-01T00:00:00.000Z');

    expect(isSuperAdminEmail(TEMPORARIO, lista, antesDoPrazo)).toBe(true);
    expect(isSuperAdminEmail(TEMPORARIO, lista, muitoDepois)).toBe(false);

    // A autoridade muda com o relogio; a protecao, nunca.
    for (const instante of [antesDoPrazo, muitoDepois]) {
      expect(isPlatformAccountEmail(TEMPORARIO, lista)).toBe(true);
      expect(isPlatformAccountEmail(FORA, lista)).toBe(false);
      expect(instante).toBeInstanceOf(Date);
    }
  });
});

describe('censo: prova por contagem, jamais por valor', () => {
  it('conta cada natureza de concessao', () => {
    const lista = [
      DONO,
      `${TEMPORARIO}|2026-09-05`,
      `vencido@exemplo.test|2026-08-01`,
      `ilegivel@exemplo.test|nao-e-data`,
    ].join(', ');

    const censo = superAdminRosterCensus(lista, AGORA);

    expect(censo).toEqual({
      total: 4,
      perpetual: 2,
      active: 1,
      expired: 1,
      expiringSoon: 1,
      malformed: 1,
    });
  });

  it('o censo NAO carrega endereco nenhum', () => {
    const lista = `${DONO}, ${TEMPORARIO}|2026-09-05`;

    const censo = superAdminRosterCensus(lista, AGORA);
    const serializado = JSON.stringify(censo);

    for (const endereco of [DONO, TEMPORARIO]) {
      expect(serializado).not.toContain(endereco);
      expect(serializado).not.toContain(endereco.split('@')[0]);
    }
    expect(Object.values(censo).every((v) => typeof v === 'number')).toBe(true);
  });

  it('avisa antes de vencer, dentro da janela pedida', () => {
    const lista = `${TEMPORARIO}|2026-09-20`;
    const umDia = 24 * 60 * 60 * 1000;

    expect(superAdminRosterCensus(lista, AGORA, 5 * umDia).expiringSoon).toBe(
      0,
    );
    expect(superAdminRosterCensus(lista, AGORA, 30 * umDia).expiringSoon).toBe(
      1,
    );
  });
});

describe('o prazo CHEGA nas rotas de /platform, e nao so na funcao pura', () => {
  /*
   * MEDIR EM VEZ DE ARGUMENTAR. E plausivel dizer "o guard chama
   * `isSuperAdminEmail`, logo ele herda o vencimento" — e plausivel nao e
   * medido. Estas provas exercitam o `SuperAdminGuard` DE VERDADE, que e o
   * portao das rotas de /platform, para que a heranca seja um fato
   * observado e nao uma deducao.
   *
   * O guard nao e editado por esta frente (havia trabalho vivo nele em
   * 30/08/2026); ele e apenas importado e exercitado.
   */
  function guardWith(lista: string) {
    const elevacoes: { subject: string; route: string }[] = [];
    const tenantContext = {
      elevateToPlatform: (input: { subject: string; route: string }) => {
        elevacoes.push(input);
      },
    } as unknown as TenantContextService;
    const config = {
      get: (chave: string) =>
        chave === 'SUPER_ADMIN_EMAILS' ? lista : undefined,
    } as unknown as ConfigService;
    return {
      guard: new SuperAdminGuard(config, tenantContext),
      elevacoes,
    };
  }

  function contextFor(email: string): ExecutionContext {
    class PlatformControllerDublê {}
    const handler = function listAll() {};
    return {
      switchToHttp: () => ({
        getRequest: () => ({ authUser: { email }, method: 'GET' }),
      }),
      getClass: () => PlatformControllerDublê,
      getHandler: () => handler,
    } as unknown as ExecutionContext;
  }

  it('concessao vigente ABRE o portao e eleva o escopo', () => {
    const { guard, elevacoes } = guardWith(`${DONO}, ${TEMPORARIO}|2126-01-01`);

    expect(guard.canActivate(contextFor(TEMPORARIO))).toBe(true);
    expect(elevacoes).toHaveLength(1);
  });

  it('concessao VENCIDA fecha o portao — e sem elevar escopo nenhum', () => {
    /*
     * A segunda metade importa tanto quanto a primeira: se o guard recusasse
     * DEPOIS de elevar, a trilha de auditoria registraria uma elevacao de
     * plataforma que nao aconteceu.
     *
     * O PAR NAO E DECORATIVO. Um leitor que nao entendesse a sintaxe `|` trataria
     * `consultor@x|2020-01-01` como um endereco literal que nao casa com
     * ninguem, recusaria a rota, e este caso passaria PELO MOTIVO ERRADO. Provar
     * na mesma linha que a MESMA entrada com data futura e ACEITA elimina essa
     * leitura: so um parser que de fato entende o prazo passa nos dois.
     */
    const vencida = guardWith(`${DONO}, ${TEMPORARIO}|2020-01-01`);
    const vigente = guardWith(`${DONO}, ${TEMPORARIO}|2126-01-01`);

    expect(() => vencida.guard.canActivate(contextFor(TEMPORARIO))).toThrow(
      ForbiddenException,
    );
    expect(vencida.elevacoes).toEqual([]);

    expect(vigente.guard.canActivate(contextFor(TEMPORARIO))).toBe(true);
    expect(vigente.elevacoes).toHaveLength(1);
  });

  it('o dono, sem prazo, atravessa o vencimento do outro', () => {
    const { guard } = guardWith(`${DONO}, ${TEMPORARIO}|2020-01-01`);

    expect(guard.canActivate(contextFor(DONO))).toBe(true);
  });

  it('prazo ILEGIVEL mantem o portao ABERTO — o dono nunca fica de fora', () => {
    const { guard } = guardWith(`${DONO}|2026-13-45`);

    expect(guard.canActivate(contextFor(DONO))).toBe(true);
  });
});

describe('CONTROLE NEGATIVO: com o banco fora do ar, o dono continua entrando', () => {
  /*
   * O desenho inteiro vale pela promessa de que a variavel de ambiente segue
   * sendo o caminho de ultima instancia. Uma promessa dessas so vale medida.
   *
   * Duas provas independentes, porque cada uma pega um jeito diferente de
   * quebra-la: uma pega quem ADICIONA uma leitura de banco, a outra pega quem
   * a torna assincrona para poder esperar por ela.
   */

  it('o modulo da decisao nao importa NADA — nem Prisma, nem Nest, nem rede', () => {
    const fonte = readFileSync(join(__dirname, 'super-admin.ts'), 'utf8');
    const imports = fonte.match(/^\s*import\s.+$/gm) ?? [];

    /*
     * Zero importacoes e a prova estrutural: um modulo que nao importa nada nao
     * tem como consultar banco, cache ou rede. No dia em que alguem escrever
     * `import { PrismaService }` aqui para "enriquecer" a decisao, esta linha
     * fica vermelha ANTES de o dono descobrir que perdeu a plataforma durante
     * um incidente de banco.
     */
    expect(imports).toEqual([]);
  });

  it('a decisao e SINCRONA: nao existe promessa para o banco resolver', () => {
    const lista = `${DONO}`;
    const veredito: unknown = isSuperAdminEmail(DONO, lista);

    expect(typeof veredito).toBe('boolean');
    expect(veredito).not.toBeInstanceOf(Promise);
    expect(isPlatformAccountEmail(DONO, lista)).toBe(true);
  });

  it('sob um mundo em que TODA E/S explode, a decisao continua saindo', () => {
    /*
     * A encenacao do banco fora do ar sem subir banco nenhum: se qualquer
     * caminho desta decisao tentasse alcancar o mundo, ele passaria por um
     * destes e o teste morreria com a excecao.
     */
    /*
     * `(): never` de proposito: um retorno que nunca acontece e atribuivel a
     * qualquer assinatura, entao a substituicao nao precisa de `as` nenhum —
     * e o proprio compilador confirma que o dublê cabe no lugar do original.
     */
    const bancoForaDoAr = (): never => {
      throw new Error('ECONNREFUSED: o banco esta fora do ar');
    };
    const originais = {
      fetch: globalThis.fetch,
      setTimeout: globalThis.setTimeout,
    };
    globalThis.fetch = bancoForaDoAr;
    globalThis.setTimeout = bancoForaDoAr as unknown as typeof setTimeout;

    try {
      const lista = `${DONO}, ${TEMPORARIO}|2026-09-15`;
      expect(isSuperAdminEmail(DONO, lista, AGORA)).toBe(true);
      expect(isPlatformAccountEmail(DONO, lista)).toBe(true);
      expect(superAdminRosterCensus(lista, AGORA).total).toBe(2);
    } finally {
      globalThis.fetch = originais.fetch;
      globalThis.setTimeout = originais.setTimeout;
    }
  });
});
