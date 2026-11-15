import { sortModifiersByMenu } from './modifier-menu-order';

/**
 * A comanda do pedido de "2 Pizzas Clássicas + Coca-Cola" da Dom Vitorio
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
    // A ordem em que o banco devolveu (uuid): a da comanda ilegivel.
    const doBanco = [
      opcao('0a', 'Primeira borda: Sem borda', 'primeira-borda', 2),
      opcao('1b', 'Segunda: Marguerita', 'segunda-sabores', 4),
      opcao('2c', 'Primeira: Cala Catu', 'primeira-sabores', 2),
      opcao('3d', 'Coca-Cola tradicional', 'coca', 0),
      opcao('4e', 'Segunda: Muçarela', 'segunda-sabores', 6),
      opcao('5f', 'Segunda borda: Sem borda', 'segunda-borda', 2),
    ];

    expect(sortModifiersByMenu(doBanco, grupos).map((o) => o.nome)).toEqual([
      'Primeira: Cala Catu',
      'Primeira borda: Sem borda',
      'Segunda: Marguerita',
      'Segunda: Muçarela',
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
   * `ProductModifierGroup.sortOrder` nasce 0 por padrao: dois passos empatados
   * existem de verdade. O desempate dependia da ordem em que o banco devolveu
   * a lista `groups`, que nao e garantida.
   */
  describe('dois passos com o mesmo sortOrder', () => {
    const passos = [
      { modifierGroupId: 'passo-z', sortOrder: 0 },
      { modifierGroupId: 'passo-x', sortOrder: 1 },
      { modifierGroupId: 'passo-y', sortOrder: 1 },
      { modifierGroupId: 'passo-w', sortOrder: 2 },
    ];
    const todasAsOrdens = <T>(lista: T[]): T[][] =>
      lista.length <= 1
        ? [lista]
        : lista.flatMap((primeiro, i) =>
            todasAsOrdens([...lista.slice(0, i), ...lista.slice(i + 1)]).map(
              (resto) => [primeiro, ...resto],
            ),
          );
    // Na ordem antiga, Y aparece antes de X; W aparece primeiro de todos, mas
    // o sortOrder 2 dele manda (quem nao empata sai como antes).
    const doBanco = [
      opcao('1', 'W', 'passo-w', 0),
      opcao('2', 'Y segunda', 'passo-y', 1),
      opcao('3', 'X', 'passo-x', 0),
      opcao('4', 'Y primeira', 'passo-y', 0),
      opcao('5', 'Z', 'passo-z', 0),
    ];

    it('o empate sai pela primeira aparicao do grupo na ordem antiga', () => {
      expect(sortModifiersByMenu(doBanco, passos).map((o) => o.nome)).toEqual([
        'Z',
        'Y primeira',
        'Y segunda',
        'X',
        'W',
      ]);
    });

    it('qualquer ordem da lista groups da o MESMO resultado', () => {
      const resultados = new Set(
        todasAsOrdens(passos).map((ordemDosPassos) =>
          sortModifiersByMenu(doBanco, ordemDosPassos)
            .map((o) => o.nome)
            .join(' | '),
        ),
      );
      expect([...resultados]).toEqual(['Z | Y primeira | Y segunda | X | W']);
    });
  });
});
