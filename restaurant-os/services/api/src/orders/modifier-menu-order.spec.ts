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
});
