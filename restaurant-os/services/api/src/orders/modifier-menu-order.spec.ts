import {
  sortModifiersByMenu,
  type MenuGroupPosition,
} from './modifier-menu-order';

/**
 * A comanda do pedido de "2 Pizzas Classicas + Coca-Cola" da Dom Vitorio
 * (14/11/2026) saiu com a 2a pizza antes da 1a e a borda de uma no meio dos
 * sabores da outra: as opcoes nascem com o mesmo `createdAt` e o desempate era
 * o uuid.
 */
describe('sortModifiersByMenu', () => {
  const MESMA_HORA = new Date('2026-11-14T23:34:00.000Z');
  const grupos = [
    { modifierGroupId: 'primeira-sabores', sortOrder: 0 },
    { modifierGroupId: 'primeira-borda', sortOrder: 1 },
    { modifierGroupId: 'segunda-sabores', sortOrder: 2 },
    { modifierGroupId: 'segunda-borda', sortOrder: 3 },
    { modifierGroupId: 'coca', sortOrder: 4 },
  ];
  const opcao = (
    id: string,
    nome: string,
    modifierGroupId: string,
    sortOrder: number,
  ) => ({
    id,
    nome,
    createdAt: MESMA_HORA,
    modifier: { modifierGroupId, sortOrder },
  });

  it('segue os passos do produto e, dentro de cada passo, a ordem do grupo', () => {
    // A ordem em que o banco devolveu (uuid): a da comanda ilegivel. Dentro
    // do passo da 2a pizza, o uuid e o alfabeto poem a Marguerita antes da
    // Mucarela; so o `sortOrder` do grupo (4 contra 6) diz o contrario.
    const doBanco = [
      opcao('0a', 'Primeira borda: Sem borda', 'primeira-borda', 2),
      opcao('1b', 'Segunda: Marguerita', 'segunda-sabores', 6),
      opcao('2c', 'Primeira: Cala Catu', 'primeira-sabores', 2),
      opcao('3d', 'Coca-Cola tradicional', 'coca', 0),
      opcao('4e', 'Segunda: Muçarela', 'segunda-sabores', 4),
      opcao('5f', 'Segunda borda: Sem borda', 'segunda-borda', 2),
    ];

    expect(sortModifiersByMenu(doBanco, grupos).map((o) => o.nome)).toEqual([
      'Primeira: Cala Catu',
      'Primeira borda: Sem borda',
      'Segunda: Muçarela',
      'Segunda: Marguerita',
      'Segunda borda: Sem borda',
      'Coca-Cola tradicional',
    ]);
  });

  it('a posicao do passo vem do sortOrder do produto, nao da ordem da lista', () => {
    const ordem = sortModifiersByMenu(
      [opcao('a', 'B', 'grupo-b', 0), opcao('b', 'A', 'grupo-a', 0)],
      [
        { modifierGroupId: 'grupo-b', sortOrder: 5 },
        { modifierGroupId: 'grupo-a', sortOrder: 1 },
      ],
    );
    expect(ordem.map((o) => o.nome)).toEqual(['A', 'B']);
  });

  it('opcao sem lugar no cardapio de hoje vai para o fim e nunca some', () => {
    const ordem = sortModifiersByMenu(
      [
        { id: 'x', nome: 'apagada', createdAt: MESMA_HORA, modifier: null },
        opcao('y', 'Coca', 'coca', 0),
        opcao('z', 'grupo desligado', 'outro-grupo', 0),
      ],
      grupos,
    );
    expect(ordem.map((o) => o.nome)).toEqual([
      'Coca',
      'grupo desligado',
      'apagada',
    ]);
  });

  it('sem cardapio, mantem a ordem antiga (createdAt e depois a de chegada)', () => {
    const cedo = {
      id: '2',
      nome: 'cedo',
      createdAt: new Date(1),
      modifier: null,
    };
    const tarde = {
      id: '1',
      nome: 'tarde',
      createdAt: new Date(2),
      modifier: null,
    };
    expect(
      sortModifiersByMenu([tarde, cedo], undefined).map((o) => o.nome),
    ).toEqual(['cedo', 'tarde']);
  });

  it('nao muda a lista recebida', () => {
    const lista = [
      opcao('1', 'Coca', 'coca', 0),
      opcao('2', 'Cala', 'primeira-sabores', 0),
    ];
    const copia = [...lista];
    sortModifiersByMenu(lista, grupos);
    expect(lista).toEqual(copia);
  });

  /**
   * O fim da fila comparava o `Modifier.sortOrder` de grupos diferentes: o
   * grupo desligado A (opcoes 0 e 2) e o grupo desligado B (opcao 1) saiam
   * A0, B1, A2 — a opcao de B no meio do bloco de A.
   */
  describe('fim da fila: um bloco por grupo, nunca misturado', () => {
    const nomes = (lista: { nome: string }[]) => lista.map((o) => o.nome);

    it('A chegou primeiro: A0, A2, B1', () => {
      const ordem = sortModifiersByMenu(
        [
          opcao('1', 'A2', 'desligado-a', 2),
          opcao('2', 'B1', 'desligado-b', 1),
          opcao('3', 'Coca', 'coca', 0),
          opcao('4', 'A0', 'desligado-a', 0),
        ],
        grupos,
      );
      expect(nomes(ordem)).toEqual(['Coca', 'A0', 'A2', 'B1']);
    });

    it('B chegou primeiro: B1, A0, A2', () => {
      const ordem = sortModifiersByMenu(
        [
          opcao('1', 'B1', 'desligado-b', 1),
          opcao('2', 'A2', 'desligado-a', 2),
          opcao('3', 'A0', 'desligado-a', 0),
          opcao('4', 'Coca', 'coca', 0),
        ],
        grupos,
      );
      expect(nomes(ordem)).toEqual(['Coca', 'B1', 'A0', 'A2']);
    });

    it('quem chegou primeiro e decidido pelo createdAt antes da posicao', () => {
      const cedo = new Date('2026-11-14T23:30:00.000Z');
      const ordem = sortModifiersByMenu(
        [
          opcao('1', 'A2', 'desligado-a', 2),
          opcao('2', 'A0', 'desligado-a', 0),
          { ...opcao('3', 'B1', 'desligado-b', 1), createdAt: cedo },
        ],
        grupos,
      );
      expect(nomes(ordem)).toEqual(['B1', 'A0', 'A2']);
    });

    it('opcao sem grupo vai por ultimo, na ordem antiga, sem entrar em bloco nenhum', () => {
      const ordem = sortModifiersByMenu(
        [
          opcao('1', 'A5', 'desligado-a', 5),
          {
            id: '2',
            nome: 'sem grupo 1',
            createdAt: MESMA_HORA,
            modifier: null,
          },
          opcao('3', 'A1', 'desligado-a', 1),
          {
            id: '4',
            nome: 'sem grupo 2',
            createdAt: MESMA_HORA,
            // O sortOrder 0 nao pode puxar a opcao para a frente de A1.
            modifier: { modifierGroupId: null, sortOrder: 0 },
          },
          opcao('5', 'B3', 'desligado-b', 3),
          opcao('6', 'Coca', 'coca', 0),
        ],
        grupos,
      );
      expect(nomes(ordem)).toEqual([
        'Coca',
        'A1',
        'A5',
        'B3',
        'sem grupo 1',
        'sem grupo 2',
      ]);
    });
  });

  /**
   * `ProductModifierGroup.sortOrder` nasce 0 por padrao, e a importacao de
   * catalogo pode repetir numero: dois passos empatados existem de verdade. O
   * desempate era a primeira aparicao do grupo na ordem antiga das opcoes, que
   * muda de leitura para leitura (o recibo ordena as opcoes por `createdAt,
   * id`; a comanda impressa e a cozinha nao ordenam): o recibo saia com os
   * passos numa ordem e a comanda em outra. Agora so o produto decide: a data
   * do vinculo do passo, depois o id do vinculo, depois o `modifierGroupId`.
   */
  describe('dois passos com o mesmo sortOrder', () => {
    const todasAsOrdens = <T>(lista: T[]): T[][] =>
      lista.length <= 1
        ? [lista]
        : lista.flatMap((primeiro, i) =>
            todasAsOrdens([...lista.slice(0, i), ...lista.slice(i + 1)]).map(
              (resto) => [primeiro, ...resto],
            ),
          );
    const nomes = (lista: { nome: string }[]) =>
      lista.map((o) => o.nome).join(' | ');
    /** Toda ordem da lista `groups` com toda ordem das opcoes do item. */
    const todosOsResultados = (
      opcoes: ReturnType<typeof opcao>[],
      passos: MenuGroupPosition[],
    ) => {
      const resultados = new Set<string>();
      for (const ordemDosPassos of todasAsOrdens(passos)) {
        for (const ordemDasOpcoes of todasAsOrdens(opcoes)) {
          resultados.add(
            nomes(sortModifiersByMenu(ordemDasOpcoes, ordemDosPassos)),
          );
        }
      }
      return [...resultados];
    };

    const VINCULO_0 = new Date('2026-09-30T12:00:00.000Z');
    const VINCULO_1 = new Date('2026-10-01T12:00:00.000Z');
    const VINCULO_2 = new Date('2026-10-02T12:00:00.000Z');
    // A, B e X empatam no sortOrder 1. X foi vinculado depois (e o id dele e
    // o menor: a data vem antes do id). A e B foram vinculados juntos: decide
    // o id do vinculo, contra a ordem do modifierGroupId. W foi vinculado
    // primeiro de todos, mas o sortOrder 2 dele manda.
    const passos = [
      {
        modifierGroupId: 'passo-w',
        sortOrder: 2,
        createdAt: VINCULO_0,
        id: 'vinculo-0',
      },
      {
        modifierGroupId: 'passo-x',
        sortOrder: 1,
        createdAt: VINCULO_2,
        id: 'vinculo-1',
      },
      {
        modifierGroupId: 'passo-a',
        sortOrder: 1,
        createdAt: VINCULO_1,
        id: 'vinculo-9',
      },
      {
        modifierGroupId: 'passo-b',
        sortOrder: 1,
        createdAt: VINCULO_1,
        id: 'vinculo-3',
      },
    ];
    // Na ordem antiga, A aparece antes de X e X antes de B: a regra antiga
    // dava A, X, B.
    const doBanco = [
      opcao('1', 'W', 'passo-w', 0),
      opcao('2', 'A segunda', 'passo-a', 1),
      opcao('3', 'X', 'passo-x', 0),
      opcao('4', 'A primeira', 'passo-a', 0),
      opcao('5', 'B', 'passo-b', 0),
    ];
    const ESPERADO = 'B | A primeira | A segunda | X | W';

    it('o empate sai pela data do vinculo do passo e depois pelo id do vinculo', () => {
      expect(nomes(sortModifiersByMenu(doBanco, passos))).toBe(ESPERADO);
    });

    it('qualquer ordem da lista groups e das opcoes do item da o MESMO resultado', () => {
      expect(todosOsResultados(doBanco, passos)).toEqual([ESPERADO]);
    });

    it('nem a hora das opcoes muda a ordem dos passos', () => {
      // O recibo ordena as opcoes por `createdAt`: B gravada primeiro e A
      // primeira por ultimo nao podem trocar os passos de lugar.
      const horas = [
        '23:34:05',
        '23:34:04',
        '23:34:03',
        '23:34:06',
        '23:34:01',
      ];
      const comHora = doBanco.map((o, i) => ({
        ...o,
        createdAt: new Date(`2026-11-14T${horas[i]}.000Z`),
      }));
      expect(nomes(sortModifiersByMenu(comHora, passos))).toBe(ESPERADO);
    });

    it('a data do vinculo como texto da o mesmo resultado que a Date', () => {
      const comTexto = passos.map((passo) => ({
        ...passo,
        createdAt: passo.createdAt.toISOString(),
      }));
      expect(nomes(sortModifiersByMenu(doBanco, comTexto))).toBe(ESPERADO);
    });

    it('sem data e sem id do vinculo, o empate sai pelo modifierGroupId', () => {
      const semVinculo = [
        { modifierGroupId: 'passo-c', sortOrder: 0 },
        { modifierGroupId: 'passo-a', sortOrder: 0 },
        { modifierGroupId: 'passo-b', sortOrder: 0 },
      ];
      const opcoes = [
        opcao('1', 'C', 'passo-c', 0),
        opcao('2', 'B', 'passo-b', 0),
        opcao('3', 'A', 'passo-a', 0),
      ];
      expect(todosOsResultados(opcoes, semVinculo)).toEqual(['A | B | C']);
    });

    it('passo sem data ou sem id vai depois de quem tem, no mesmo degrau', () => {
      const incompletos = [
        // Sem data: depois de todos os que tem data.
        { modifierGroupId: 'passo-a', sortOrder: 0, id: 'vinculo-1' },
        {
          modifierGroupId: 'passo-b',
          sortOrder: 0,
          createdAt: VINCULO_1,
          id: 'vinculo-2',
        },
        // Mesma data de B, sem id: depois de B.
        { modifierGroupId: 'passo-c', sortOrder: 0, createdAt: VINCULO_1 },
      ];
      const opcoes = [
        opcao('1', 'A', 'passo-a', 0),
        opcao('2', 'C', 'passo-c', 0),
        opcao('3', 'B', 'passo-b', 0),
      ];
      expect(todosOsResultados(opcoes, incompletos)).toEqual(['B | C | A']);
    });
  });
});
