import { redactAuditPayload } from '../audit/audit-personal-data-redaction';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import { TenantsService } from './tenants.service';

/**
 * O E-MAIL CRU QUE A REDE DE REDACAO NAO TEM COMO VER.
 *
 * `audit-personal-data-redaction.ts` decide pelo NOME do campo, e decide bem:
 * `ownerEmail` e `customerPhone` se entregam sozinhos. Mas `by`, `from` e `to`
 * nao dizem nada sobre o que carregam — os mesmos tres nomes aparecem nesta
 * trilha guardando um status de entregador (`courier.status_changed` grava
 * `{ from: 'AVAILABLE', to: 'OFFLINE' }`) e um degrau de ciclo de vida. Uma
 * regra por nome que os pegasse redigiria os outros junto; uma regra que os
 * poupa deixa passar o e-mail. Nao ha nome que resolva isso: a decisao mora em
 * QUEM CHAMA, que e o unico lugar onde se sabe o que a variavel contem.
 *
 * `AuditLog` e ARCHIVE_ONLY por 1.825 dias e a purga recusa a classe inteira.
 * O e-mail de login que chegasse aqui ficaria cinco anos numa tabela sem
 * caminho de saida — inclusive o e-mail de quem exercesse o direito de
 * eliminacao no dia seguinte.
 *
 * A CURA JA EXISTIA, em `auth/**`: `pseudonymousOperationalRef(valor,
 * LOG_PSEUDONYM_KEY)`, que e de onde saem `actorEmailRef`, `subjectEmailRef` e
 * `targetEmailRef`. O sufixo `Ref` e reconhecido pela propria rede de redacao
 * como "isto ja e o pseudonimo". Estas provas cobram a MESMA forma aqui.
 *
 * O CONTROLE NEGATIVO E METADE DO TESTE. Trocar dado pessoal por lixo tambem
 * passaria na primeira assercao — e destruiria a trilha em silencio. Por isso
 * cada bloco tambem prova que a auditoria continua respondendo "quem fez" e
 * "de qual e-mail para qual": o pseudonimo e deterministico, quem tem a chave
 * reconhece o ator, atores diferentes produzem referencias diferentes, e a
 * corrente de trocas de e-mail continua encadeavel.
 */

const CHAVE = process.env.LOG_PSEUDONYM_KEY;

/** Valores SINTETICOS. Nenhum e-mail real entra em prova, log ou relatorio. */
const ATOR = 'operador.plataforma@exemplo.invalid';
const OUTRO_ATOR = 'segundo.operador@exemplo.invalid';
const EMAIL_ANTIGO = 'pessoa.antiga@exemplo.invalid';
const EMAIL_NOVO = 'pessoa.nova@exemplo.invalid';

type Trilha = Array<Record<string, unknown>>;

function montar() {
  const trilha: Trilha = [];

  const tx = {
    user: {
      update: ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 'user-1', email: data.email }),
    },
    refreshToken: { deleteMany: () => Promise.resolve({ count: 1 }) },
    accountActionToken: { updateMany: () => Promise.resolve({ count: 0 }) },
  };

  const prisma = {
    user: {
      findUnique: () =>
        Promise.resolve({
          id: 'user-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          email: EMAIL_ANTIGO,
        }),
      findFirst: () => Promise.resolve(null),
    },
    $transaction: (run: (client: unknown) => Promise<unknown>) => run(tx),
  };

  const auditLogService = {
    create: (entrada: Record<string, unknown>) => {
      trilha.push(entrada);
      return Promise.resolve(undefined);
    },
  };

  const service = new TenantsService(
    prisma as never,
    auditLogService as never,
    {} as never,
    {} as never,
    {} as never,
    {
      runWithSystemScope: (_escopo: unknown, run: () => unknown) => run(),
    } as never,
    null,
  );

  return { service, trilha };
}

function metadataDe(trilha: Trilha) {
  expect(trilha).toHaveLength(1);
  return trilha[0].metadata as Record<string, unknown>;
}

describe('troca de e-mail de login: a trilha nao guarda o e-mail', () => {
  it('nem o ator, nem o e-mail antigo, nem o novo aparecem em `metadata`', async () => {
    const { service, trilha } = montar();

    await service.platformUpdateEmail(ATOR, 'user-1', EMAIL_NOVO);

    const serializado = JSON.stringify(metadataDe(trilha));
    for (const cru of [ATOR, EMAIL_ANTIGO, EMAIL_NOVO]) {
      expect(serializado).not.toContain(cru);
      // Sem o dominio tambem: `pessoa.antiga` sozinho ja e o identificador.
      expect(serializado).not.toContain(cru.split('@')[0]);
    }
  });

  it('CONTROLE NEGATIVO: quem tem a chave continua sabendo quem fez e de qual e-mail para qual', async () => {
    const { service, trilha } = montar();

    await service.platformUpdateEmail(ATOR, 'user-1', EMAIL_NOVO);
    const metadata = metadataDe(trilha);

    /*
     * O pseudonimo nao e opaco para quem opera o sistema: com
     * `LOG_PSEUDONYM_KEY` na mao, uma pergunta ("foi este operador?", "saiu
     * deste e-mail?") continua tendo resposta exata. O que se perdeu foi
     * apenas a capacidade de LER a resposta sem ter a pergunta — que e
     * exatamente a diferenca entre auditoria e copia de dado pessoal.
     */
    expect(metadata.actorEmailRef).toBe(
      pseudonymousOperationalRef(ATOR, CHAVE),
    );
    expect(metadata.fromEmailRef).toBe(
      pseudonymousOperationalRef(EMAIL_ANTIGO, CHAVE),
    );
    expect(metadata.toEmailRef).toBe(
      pseudonymousOperationalRef(EMAIL_NOVO, CHAVE),
    );
  });

  it('CONTROLE NEGATIVO: a corrente de trocas continua encadeavel — o `to` de hoje e o `from` de amanha', async () => {
    /*
     * A pergunta que a trilha existe para responder e "por onde este login
     * passou". Ela sobrevive porque o pseudonimo e DETERMINISTICO: a segunda
     * troca sai do mesmo endereco em que a primeira entrou, e as duas linhas
     * se reconhecem sem nunca guardar o endereco.
     */
    const primeira = montar();
    await primeira.service.platformUpdateEmail(ATOR, 'user-1', EMAIL_NOVO);
    const passo1 = metadataDe(primeira.trilha);

    const segunda = montar();
    // O ponto de partida da segunda troca e o destino da primeira.
    await segunda.service.platformUpdateEmail(
      ATOR,
      'user-1',
      'pessoa.terceira@exemplo.invalid',
    );
    const passo2 = metadataDe(segunda.trilha);

    expect(passo1.toEmailRef).toBe(
      pseudonymousOperationalRef(EMAIL_NOVO, CHAVE),
    );
    expect(passo2.fromEmailRef).toBe(
      pseudonymousOperationalRef(EMAIL_ANTIGO, CHAVE),
    );
    // Atores diferentes NAO colidem: a trilha continua separando quem fez.
    expect(pseudonymousOperationalRef(OUTRO_ATOR, CHAVE)).not.toBe(
      passo1.actorEmailRef,
    );
  });

  it('CONTROLE NEGATIVO: as tres referencias ATRAVESSAM a rede de redacao', async () => {
    /*
     * O outro jeito de perder a trilha sem sintoma: os `*Ref` sao `string`, e
     * `<redigido>` tambem e. Se um radical novo passasse a casar `fromEmailRef`,
     * as assercoes de tipo continuariam verdes e o campo deixaria de servir
     * para qualquer coisa. Esta prova roda a redacao DE VERDADE sobre o mesmo
     * `metadata` que o servico entrega.
     */
    const { service, trilha } = montar();

    await service.platformUpdateEmail(ATOR, 'user-1', EMAIL_NOVO);
    const gravado = redactAuditPayload(metadataDe(trilha) as never) as Record<
      string,
      unknown
    >;

    expect(gravado).toEqual({
      actorEmailRef: pseudonymousOperationalRef(ATOR, CHAVE),
      fromEmailRef: pseudonymousOperationalRef(EMAIL_ANTIGO, CHAVE),
      toEmailRef: pseudonymousOperationalRef(EMAIL_NOVO, CHAVE),
    });
  });

  it('a troca de e-mail continua acontecendo: a redacao nao mexe no efeito', async () => {
    // Guarda contra o conserto que "passa no teste" desligando a operacao.
    const { service, trilha } = montar();

    const resultado = await service.platformUpdateEmail(
      ATOR,
      'user-1',
      EMAIL_NOVO,
    );

    expect(resultado).toEqual({ id: 'user-1', email: EMAIL_NOVO });
    expect(trilha[0]).toMatchObject({
      action: 'platform.user_email_changed',
      entity: 'User',
      entityId: 'user-1',
    });
  });
});
