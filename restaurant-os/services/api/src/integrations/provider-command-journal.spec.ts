import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';
import {
  assertCommandSupported,
  backoffMs,
  catalogCategoryReceiptDecision,
  deriveCatalogCategoryReceiptKey,
  deriveCommandIdempotencyKey,
  isCommandDue,
  isReplaySafe,
  nextCommandState,
  PROVIDER_COMMAND_REPLAY_SAFETY,
  ProviderCommandUnsupportedError,
  unclassifiedProviderCommandTypes,
} from './provider-command-journal';

const now = new Date('2026-07-28T12:00:00.000Z');

function state(
  overrides: Partial<{
    attempts: number;
    maxAttempts: number;
    type: string;
  }> = {},
) {
  return {
    status: ProviderCommandStatus.IN_FLIGHT,
    attempts: 0,
    maxAttempts: 3,
    // Default deliberadamente NAO seguro para reenvio: e o caso que o diario
    // existe para tratar, entao ele e o que os testes exercitam por omissao.
    type: ProviderCommandType.ACCEPT_ORDER as string,
    ...overrides,
  };
}

describe('nextCommandState', () => {
  it('conclui e guarda a referencia do provedor no sucesso', () => {
    const result = nextCommandState(
      state(),
      { kind: 'SUCCESS', providerRef: 'ifood-ack-1' },
      now,
    );

    expect(result.status).toBe(ProviderCommandStatus.SUCCEEDED);
    expect(result.providerRef).toBe('ifood-ack-1');
    expect(result.nextAttemptAt).toBeNull();
    expect(result.requiresReconciliation).toBe(false);
  });

  /**
   * O provedor respondeu recusando: sabemos que NAO aplicou. Repetir gastaria a
   * mesma recusa, e marcar para reconciliacao mandaria um humano investigar um
   * caso que ja tem resposta.
   */
  it('nao repete nem reconcilia uma recusa definitiva', () => {
    const result = nextCommandState(
      state(),
      { kind: 'PERMANENT', error: 'ORDER_ALREADY_CONCLUDED' },
      now,
    );

    expect(result.status).toBe(ProviderCommandStatus.REJECTED);
    expect(result.nextAttemptAt).toBeNull();
    expect(result.requiresReconciliation).toBe(false);
  });

  it('reagenda com espera crescente enquanto houver tentativa', () => {
    const first = nextCommandState(
      state({ attempts: 0 }),
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );
    const second = nextCommandState(
      state({ attempts: 1 }),
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );

    expect(first.status).toBe(ProviderCommandStatus.PENDING);
    expect(first.nextAttemptAt).toEqual(new Date(now.getTime() + 2_000));
    expect(second.nextAttemptAt).toEqual(new Date(now.getTime() + 4_000));
    expect(second.nextAttemptAt!.getTime()).toBeGreaterThan(
      first.nextAttemptAt!.getTime(),
    );
  });

  it('limita a espera para o pedido nao ficar parado indefinidamente', () => {
    expect(backoffMs(1)).toBe(2_000);
    expect(backoffMs(50)).toBe(5 * 60_000);
  });

  /*
   * ===================================================================
   * JITTER (29/08/2026) — criterio Shipping do iFood
   * ===================================================================
   *
   * "Retry com backoff exponencial, multiplicador 2x COM JITTER (1s, 2s, 4s,
   * 8s), maximo 3-5 tentativas." O 2x e o teto ja existiam; o jitter nao — e
   * este e o caminho de confirmar/cancelar/despachar. Sem ele, um 5xx que
   * reprova o lote inteiro faz TODOS os comandos voltarem no mesmo
   * milissegundo, e cada resposta de erro conta na taxa de 24 h que bloqueia
   * a conta (>2% em /confirm e /requestCancellation).
   */
  it('espalha a retentativa com jitter deterministico semeado pela chave', () => {
    const nominal = backoffMs(3);
    const sementes = [
      'chave-comando-a',
      'chave-comando-b',
      'chave-comando-c',
      'chave-comando-d',
      'chave-comando-e',
    ];
    const esperas = sementes.map((seed) => backoffMs(3, seed));

    // 1. Nenhuma linha cai no valor nominal: o rebanho deixou de ser
    //    sincronizado. (Antes de 29/08 as cinco davam exatamente `nominal`.)
    expect(new Set(esperas).size).toBe(sementes.length);
    // 2. O desvio fica dentro de +-25% do nominal — jitter, nao outra escada.
    for (const espera of esperas) {
      expect(espera).toBeGreaterThanOrEqual(Math.floor(nominal * 0.75));
      expect(espera).toBeLessThanOrEqual(Math.ceil(nominal * 1.25));
    }
    // 3. DETERMINISTICO: a mesma semente e a mesma tentativa devolvem o mesmo
    //    instante — dois processos que reprocessem a linha nao brigam.
    expect(backoffMs(3, sementes[0])).toBe(esperas[0]);
    // 4. E depende da TENTATIVA, senao a linha teria sempre o mesmo desvio
    //    relativo e duas sementes proximas andariam coladas na escada toda.
    expect(backoffMs(4, sementes[0]) / 2).not.toBe(esperas[0]);
  });

  it('o jitter nunca empurra a espera alem do teto', () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      expect(backoffMs(50, seed)).toBeLessThanOrEqual(5 * 60_000);
    }
  });

  it('agenda a retentativa com a semente da linha, nao com o valor nominal', () => {
    const seed = 'idem-key-do-comando';
    const comJitter = nextCommandState(
      { ...state({ attempts: 1 }), seed },
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );
    expect(comJitter.nextAttemptAt).toEqual(
      new Date(now.getTime() + backoffMs(2, seed)),
    );
    // Sem semente, o comportamento historico segue intacto.
    const semJitter = nextCommandState(
      state({ attempts: 1 }),
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );
    expect(semJitter.nextAttemptAt).toEqual(new Date(now.getTime() + 4_000));
  });

  /**
   * A distincao que justifica dois estados de falha. Em ambos o comando parou,
   * mas so um deles deixa duvida sobre o que aconteceu do outro lado.
   */
  it('separa "o provedor nunca processou" de "nao sabemos se processou"', () => {
    const transient = nextCommandState(
      state({ attempts: 2, maxAttempts: 3 }),
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );
    const unknown = nextCommandState(
      state({ attempts: 2, maxAttempts: 3 }),
      { kind: 'UNKNOWN', error: 'socket hang up' },
      now,
    );

    expect(transient.status).toBe(ProviderCommandStatus.FAILED);
    // 503 significa que a requisicao foi recusada na porta: nada aplicado.
    expect(transient.requiresReconciliation).toBe(false);

    expect(unknown.status).toBe(ProviderCommandStatus.FAILED);
    // Timeout pode ter aplicado o efeito sem a resposta voltar.
    expect(unknown.requiresReconciliation).toBe(true);
  });

  it('conta a tentativa mesmo quando ela falha', () => {
    const result = nextCommandState(
      state({ attempts: 1 }),
      { kind: 'TRANSIENT', error: 'HTTP 429' },
      now,
    );
    expect(result.attempts).toBe(2);
  });

  /**
   * O DEFEITO QUE MOTIVOU TUDO, no nivel da decisao.
   *
   * Ate 16/08/2026 este caso caia no reagendamento: com tentativas sobrando, um
   * `UNKNOWN` virava PENDING e o drain disparava o MESMO comando de novo. Como
   * a chave de idempotencia nunca vai no fio do iFood, o parceiro nao
   * deduplicava — e o timeout de um despacho ja aceito virava um segundo
   * despacho.
   */
  it('nao reagenda comando de efeito desconhecido que o parceiro nao deduplica', () => {
    const result = nextCommandState(
      // Tentativas de sobra: o antigo caminho teria reagendado.
      state({ attempts: 0, maxAttempts: 5, type: 'DISPATCH_ORDER' }),
      { kind: 'UNKNOWN', error: 'socket hang up' },
      now,
    );

    expect(result.status).toBe(ProviderCommandStatus.FAILED);
    expect(result.nextAttemptAt).toBeNull();
    expect(result.requiresReconciliation).toBe(true);
    // Nao ha desfecho conhecido para carimbar: gravar `respondedAt` aqui faria
    // a linha parecer respondida pelo parceiro.
    expect(result.respondedAt).toBeNull();
  });

  it('exige confirmacao da publicacao na primeira duvida mesmo com tentativas restantes', () => {
    expect(PROVIDER_COMMAND_REPLAY_SAFETY.PUBLISH_CATALOG_ITEM).toBe(
      'REQUIRES_CONFIRMATION',
    );
    const result = nextCommandState(
      state({ attempts: 0, maxAttempts: 5, type: 'PUBLISH_CATALOG_ITEM' }),
      { kind: 'UNKNOWN', error: 'catalog batch confirmation unavailable' },
      now,
    );

    expect(result).toMatchObject({
      status: ProviderCommandStatus.FAILED,
      attempts: 1,
      nextAttemptAt: null,
      respondedAt: null,
      requiresReconciliation: true,
    });
  });

  it('trata confirmar, despachar e cancelar como o mesmo caso', () => {
    for (const type of [
      'ACCEPT_ORDER',
      'DISPATCH_ORDER',
      'REQUEST_CANCELLATION',
    ]) {
      const result = nextCommandState(
        state({ attempts: 0, maxAttempts: 5, type }),
        { kind: 'UNKNOWN', error: 'ETIMEDOUT' },
        now,
      );
      expect([type, result.status, result.nextAttemptAt]).toEqual([
        type,
        ProviderCommandStatus.FAILED,
        null,
      ]);
    }
  });

  /**
   * A metade que impede a troca de "duplicata" por "pedido perdido": parar em
   * TODA duvida deixaria de reenviar coisas que reenviar nao duplica.
   */
  it('ainda reenvia efeito desconhecido de comando que converge por reenvio', () => {
    const result = nextCommandState(
      state({ attempts: 0, maxAttempts: 5, type: 'PAUSE_CATALOG_ITEM' }),
      { kind: 'UNKNOWN', error: 'socket hang up' },
      now,
    );

    expect(result.status).toBe(ProviderCommandStatus.PENDING);
    expect(result.nextAttemptAt).toEqual(new Date(now.getTime() + 2_000));
    expect(result.requiresReconciliation).toBe(false);
  });

  /**
   * A OUTRA metade da troca: `TRANSIENT` PROVA que o parceiro nao processou
   * (recusa na porta, ou rejeicao pre-flight). Segurar isso transformaria toda
   * instabilidade passageira do provedor em pedido parado — que e pior do que
   * o problema original.
   */
  it('continua reenviando falha que provadamente nao chegou ao parceiro', () => {
    const result = nextCommandState(
      state({ attempts: 0, maxAttempts: 5, type: 'DISPATCH_ORDER' }),
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );

    expect(result.status).toBe(ProviderCommandStatus.PENDING);
    expect(result.nextAttemptAt).not.toBeNull();
    expect(result.requiresReconciliation).toBe(false);
  });

  /** Comando desconhecido cai no lado caro da duvida, nunca no barato. */
  it('trata comando sem classificacao como nao reenviavel', () => {
    const result = nextCommandState(
      state({ attempts: 0, maxAttempts: 5, type: 'COMANDO_QUE_NAO_EXISTE' }),
      { kind: 'UNKNOWN', error: 'socket hang up' },
      now,
    );

    expect(result.status).toBe(ProviderCommandStatus.FAILED);
    expect(result.requiresReconciliation).toBe(true);
  });
});

/**
 * O contrato que o preflight de producao cobra no boot.
 *
 * Ele so tem valor se for COMPLETO: um comando novo sem classificacao herdaria
 * o lado seguro em runtime, mas ninguem saberia que a decisao nunca foi tomada.
 */
describe('PROVIDER_COMMAND_REPLAY_SAFETY', () => {
  it('classifica todos os comandos que o schema conhece', () => {
    expect(unclassifiedProviderCommandTypes()).toEqual([]);
  });

  /**
   * A prova de que o teste acima nao passa por vacuidade: se o contrato deixar
   * de enxergar um comando novo, e ESTE resultado que muda.
   */
  it('acusa um comando novo que ninguem classificou', () => {
    expect(
      unclassifiedProviderCommandTypes([
        ProviderCommandType.ACCEPT_ORDER,
        'REFUND_ORDER',
      ]),
    ).toEqual(['REFUND_ORDER']);
  });

  it('nao classifica nada fora dos dois valores do contrato', () => {
    for (const safety of Object.values(PROVIDER_COMMAND_REPLAY_SAFETY)) {
      expect(['REPLAY_SAFE', 'REQUIRES_CONFIRMATION']).toContain(safety);
    }
  });

  /**
   * Os comandos que o proprio dono nomeou como o dano a evitar. Fixados um a
   * um porque reclassificar qualquer um deles por descuido reabriria o defeito
   * sem quebrar nenhum outro teste.
   */
  it('mantem as transicoes de pedido e a mobilizacao de entregador fora do reenvio cego', () => {
    for (const type of [
      ProviderCommandType.ACCEPT_ORDER,
      ProviderCommandType.START_PREPARATION,
      ProviderCommandType.DISPATCH_ORDER,
      ProviderCommandType.CONCLUDE_ORDER,
      ProviderCommandType.REQUEST_CANCELLATION,
      'REQUEST_DRIVER',
      'CANCEL_DRIVER_REQUEST',
      // Resposta ao cancelamento pedido pelo cliente: dinheiro (estorno) e
      // uma decisao so por pedido no parceiro — nunca reenvio cego.
      'ACCEPT_CONSUMER_CANCELLATION',
      'DENY_CONSUMER_CANCELLATION',
    ]) {
      expect([type, isReplaySafe(type)]).toEqual([type, false]);
    }
  });

  it('so declara reenviavel o que converge por reenvio', () => {
    for (const type of [
      ProviderCommandType.ACKNOWLEDGE_EVENTS,
      ProviderCommandType.PAUSE_CATALOG_ITEM,
      ProviderCommandType.RESUME_CATALOG_ITEM,
    ]) {
      expect([type, isReplaySafe(type)]).toEqual([type, true]);
    }
  });
});

describe('deriveCommandIdempotencyKey', () => {
  const base = {
    connectionId: 'conn-1',
    merchantRef: 'merchant-1',
    externalId: 'order-1',
    type: ProviderCommandType.ACCEPT_ORDER,
  };

  /**
   * A propriedade que impede a dupla escrita: a retentativa de um timeout usa a
   * MESMA chave, entao o provedor deduplica. Derivar da tentativa reintroduziria
   * exatamente o problema que o diario existe para resolver.
   */
  it('nao muda entre tentativas do mesmo comando', () => {
    expect(deriveCommandIdempotencyKey(base)).toBe(
      deriveCommandIdempotencyKey(base),
    );
  });

  it('separa merchants, pedidos, tipos e conexoes', () => {
    const keys = new Set([
      deriveCommandIdempotencyKey(base),
      deriveCommandIdempotencyKey({ ...base, connectionId: 'conn-2' }),
      deriveCommandIdempotencyKey({ ...base, merchantRef: 'merchant-2' }),
      deriveCommandIdempotencyKey({ ...base, externalId: 'order-2' }),
      deriveCommandIdempotencyKey({
        ...base,
        type: ProviderCommandType.DISPATCH_ORDER,
      }),
    ]);
    expect(keys.size).toBe(5);
  });

  /**
   * O unico jeito legitimo de reemitir: um operador que ja reconciliou e quer
   * mandar o comando outra vez como evento NOVO.
   */
  it('permite reemissao deliberada por epoca', () => {
    expect(deriveCommandIdempotencyKey({ ...base, attemptEpoch: 1 })).not.toBe(
      deriveCommandIdempotencyKey(base),
    );
  });

  it('nao vaza os identificadores de origem na chave', () => {
    const key = deriveCommandIdempotencyKey(base);
    expect(key).toMatch(/^[0-9a-f]{48}$/);
    expect(key).not.toContain('order-1');
    expect(key).not.toContain('merchant-1');
  });
});

describe('assertCommandSupported', () => {
  it('deixa passar o que o provider declara', () => {
    expect(() =>
      assertCommandSupported(
        'ifood',
        [ProviderCommandType.ACKNOWLEDGE_EVENTS],
        ProviderCommandType.ACKNOWLEDGE_EVENTS,
      ),
    ).not.toThrow();
  });

  /**
   * O pior desfecho possivel seria a acao "funcionar" sem suporte real: o
   * operador acredita ter cancelado e o pedido segue na fila do parceiro.
   */
  it('recusa o comando que o provider nao suporta em vez de fingir sucesso', () => {
    expect(() =>
      assertCommandSupported(
        'ifood',
        [ProviderCommandType.ACKNOWLEDGE_EVENTS],
        ProviderCommandType.REQUEST_CANCELLATION,
      ),
    ).toThrow(ProviderCommandUnsupportedError);
  });

  it('recusa qualquer comando quando o provider nao declara nenhum', () => {
    expect(() =>
      assertCommandSupported('keeta', [], ProviderCommandType.ACCEPT_ORDER),
    ).toThrow(ProviderCommandUnsupportedError);
  });
});

describe('isCommandDue', () => {
  it('libera o comando sem agendamento', () => {
    expect(
      isCommandDue(
        { status: ProviderCommandStatus.PENDING, nextAttemptAt: null },
        now,
      ),
    ).toBe(true);
  });

  it('respeita a espera do backoff', () => {
    const future = new Date(now.getTime() + 1_000);
    expect(
      isCommandDue(
        { status: ProviderCommandStatus.PENDING, nextAttemptAt: future },
        now,
      ),
    ).toBe(false);
    expect(
      isCommandDue(
        { status: ProviderCommandStatus.PENDING, nextAttemptAt: now },
        now,
      ),
    ).toBe(true);
  });

  /**
   * Dois workers pegando o mesmo comando produziriam a dupla escrita que o
   * diario existe para impedir.
   */
  it('nunca reentrega um comando em voo nem um ja encerrado', () => {
    const terminal = [
      ProviderCommandStatus.IN_FLIGHT,
      ProviderCommandStatus.SUCCEEDED,
      ProviderCommandStatus.REJECTED,
      ProviderCommandStatus.FAILED,
      ProviderCommandStatus.ABANDONED,
    ];
    for (const status of terminal) {
      expect(isCommandDue({ status, nextAttemptAt: null }, now)).toBe(false);
    }
  });
});

/**
 * O recibo por secao de catalogo — a escrita SINCRONA que o diario passou a
 * cobrir. A regra e a mesma do resto do arquivo, aplicada ao contrario: la se
 * decide "posso reenviar?", aqui "posso criar de novo?".
 */
describe('recibo da secao de catalogo', () => {
  const TRUST_MS = 6 * 60 * 60_000;
  const FRESCO = new Date(now.getTime() - 60_000);

  function receipt(
    overrides: Partial<{
      status: ProviderCommandStatus;
      providerRef: string | null;
      updatedAt: Date;
    }> = {},
  ) {
    return {
      status: ProviderCommandStatus.SUCCEEDED,
      providerRef: 'if-cat-9',
      updatedAt: FRESCO,
      ...overrides,
    };
  }

  it('deriva a chave de (conexao, catalogo, secao) e de mais nada', () => {
    const base = {
      connectionId: 'conn-1',
      catalogId: 'catalog-1',
      categoryKey: 'bebidas',
    };
    // Estavel: e por repetir a MESMA chave que o replay reencontra o recibo.
    expect(deriveCatalogCategoryReceiptKey(base)).toBe(
      deriveCatalogCategoryReceiptKey({ ...base }),
    );
    // E sensivel aos tres componentes, um a um: colidir duas secoes faria uma
    // delas nunca ser criada; separar a mesma secao em duas chaves devolveria
    // recibo vazio justamente no replay.
    for (const diferente of [
      { ...base, connectionId: 'conn-2' },
      { ...base, catalogId: 'catalog-2' },
      { ...base, categoryKey: 'sobremesas' },
    ]) {
      expect(deriveCatalogCategoryReceiptKey(diferente)).not.toBe(
        deriveCatalogCategoryReceiptKey(base),
      );
    }
  });

  it('sem recibo, cria', () => {
    expect(catalogCategoryReceiptDecision(null, now, TRUST_MS)).toBe('CREATE');
  });

  it('reusa o id que o parceiro ja devolveu, em vez de criar a segunda secao', () => {
    expect(catalogCategoryReceiptDecision(receipt(), now, TRUST_MS)).toBe(
      'REUSE',
    );
  });

  it('so as duas provas de que nada foi criado liberam um novo POST', () => {
    for (const status of [
      // O parceiro respondeu recusando.
      ProviderCommandStatus.REJECTED,
      // TRANSIENT com tentativa sobrando, e TRANSIENT aqui so nasce de
      // requisicao que comprovadamente nao saiu do processo.
      ProviderCommandStatus.PENDING,
    ]) {
      expect([
        status,
        catalogCategoryReceiptDecision(
          receipt({ status, providerRef: null }),
          now,
          TRUST_MS,
        ),
      ]).toEqual([status, 'CREATE']);
    }
  });

  it('qualquer duvida sobre o efeito para o POST e pede conferencia', () => {
    for (const status of [
      // O processo morreu entre a gravacao e a resposta.
      ProviderCommandStatus.IN_FLIGHT,
      // Timeout, socket cortado, 2xx sem id.
      ProviderCommandStatus.FAILED,
      // Mao humana que nao passou por este caminho.
      ProviderCommandStatus.ABANDONED,
    ]) {
      expect([
        status,
        catalogCategoryReceiptDecision(
          receipt({ status, providerRef: null }),
          now,
          TRUST_MS,
        ),
      ]).toEqual([status, 'UNCONFIRMED']);
    }
  });

  it('sucesso sem id nao vira reuso — nem vira segundo POST', () => {
    // Nao da para reusar um id que nao foi gravado, e criar de novo duplicaria
    // a secao que o proprio sucesso afirma existir. Fica com o operador.
    expect(
      catalogCategoryReceiptDecision(
        receipt({ providerRef: null }),
        now,
        TRUST_MS,
      ),
    ).toBe('UNCONFIRMED');
  });

  it('recibo vencido devolve o controle ao catalogo do parceiro', () => {
    // A janela existe porque o recibo so precisa vencer a listagem do parceiro
    // enquanto ela pode nao ter propagado. Depois disso, insistir prenderia
    // para sempre quem apagou a secao no Portal.
    const vencido = new Date(now.getTime() - TRUST_MS - 1);
    for (const status of [
      ProviderCommandStatus.SUCCEEDED,
      ProviderCommandStatus.FAILED,
      ProviderCommandStatus.IN_FLIGHT,
    ]) {
      expect([
        status,
        catalogCategoryReceiptDecision(
          receipt({ status, updatedAt: vencido }),
          now,
          TRUST_MS,
        ),
      ]).toEqual([status, 'CREATE']);
    }
    // E o limite e o limite: um milissegundo dentro da janela ainda vale.
    expect(
      catalogCategoryReceiptDecision(
        receipt({ updatedAt: new Date(now.getTime() - TRUST_MS) }),
        now,
        TRUST_MS,
      ),
    ).toBe('REUSE');
  });

  it('criar secao nunca e reenviavel as cegas', () => {
    // O proprio codigo da publicacao ja a documentava como o unico POST nao
    // idempotente do fluxo; aqui isso vira contrato conferido no boot.
    expect(isReplaySafe('CREATE_CATALOG_CATEGORY')).toBe(false);
  });
});
