import {
  amendSignature,
  planOrderAmendment,
  type AmendCurrentItem,
  type AmendRequestedLine,
} from './order-amend-plan';

/**
 * "O SISTEMA DECIDE" (06/11/2026): o que ainda nao ficou pronto se refaz; o
 * que ja ficou pronto fica, e a diferenca sai em papel proprio.
 */
const KITCHEN = 'st-kitchen';
const BAR = 'st-bar';

function item(
  id: string,
  productId: string,
  overrides: Partial<AmendCurrentItem> = {},
): AmendCurrentItem {
  return {
    id,
    productId,
    quantity: 1,
    status: 'IN_PREPARATION',
    stationId: KITCHEN,
    signature: productId,
    ...overrides,
  };
}

function line(
  lineIndex: number,
  productId: string,
  overrides: Partial<AmendRequestedLine> = {},
): AmendRequestedLine {
  return {
    lineIndex,
    productId,
    quantity: 1,
    signature: productId,
    stationId: KITCHEN,
    ...overrides,
  };
}

describe('planOrderAmendment', () => {
  it('mesma sacola: nada muda e nenhuma praca imprime', () => {
    const plan = planOrderAmendment({
      current: [item('a', 'pizza'), item('b', 'coca', { stationId: BAR })],
      requested: [line(0, 'pizza'), line(1, 'coca', { stationId: BAR })],
      tickets: [],
    });
    expect(plan.unchanged).toBe(true);
    expect(plan.stations).toEqual([]);
    expect(plan.keptItemIds.sort()).toEqual(['a', 'b']);
  });

  it('so acrescimo: comanda ACRESCIMO com o que entrou, sem refazer a praca', () => {
    const plan = planOrderAmendment({
      current: [item('a', 'pizza')],
      requested: [line(0, 'pizza'), line(1, 'calzone')],
      tickets: [{ id: 't1', stationId: KITCHEN, status: 'IN_PREPARATION' }],
    });
    expect(plan.removedItemIds).toEqual([]);
    expect(plan.additions).toEqual([{ lineIndex: 1, quantity: 1 }]);
    expect(plan.stations).toEqual([
      {
        stationId: KITCHEN,
        started: false,
        keptItemIds: ['a'],
        removedItemIds: [],
        additionRefs: [0],
        paper: { kind: 'SPLIT', removal: null, addition: true },
      },
    ]);
  });

  it('quantidade a mais acrescenta so a diferenca', () => {
    const plan = planOrderAmendment({
      current: [item('a', 'xsalada', { quantity: 1 })],
      requested: [line(0, 'xsalada', { quantity: 3 })],
      tickets: [],
    });
    expect(plan.keptItemIds).toEqual(['a']);
    expect(plan.additions).toEqual([{ lineIndex: 0, quantity: 2 }]);
  });

  it('troca sem nada pronto: PEDIDO ALTERADO, uma comanda so com a lista nova', () => {
    const plan = planOrderAmendment({
      current: [item('a', 'calabresa'), item('b', 'calzone')],
      requested: [line(0, 'portuguesa'), line(1, 'calzone')],
      tickets: [{ id: 't1', stationId: KITCHEN, status: 'IN_PREPARATION' }],
    });
    expect(plan.removedItemIds).toEqual(['a']);
    expect(plan.keptItemIds).toEqual(['b']);
    expect(plan.stations[0]).toMatchObject({
      stationId: KITCHEN,
      started: false,
      keptItemIds: ['b'],
      removedItemIds: ['a'],
      paper: { kind: 'REPLACEMENT' },
    });
  });

  it('troca com prato ja pronto: RETIRAR e ACRESCIMO separados, o pronto fica', () => {
    const plan = planOrderAmendment({
      current: [
        item('a', 'calabresa'),
        item('b', 'calzone', { status: 'READY' }),
      ],
      requested: [line(0, 'portuguesa'), line(1, 'calzone')],
      tickets: [{ id: 't1', stationId: KITCHEN, status: 'IN_PREPARATION' }],
    });
    expect(plan.stations[0]).toMatchObject({
      started: true,
      keptItemIds: ['b'],
      removedItemIds: ['a'],
      paper: { kind: 'SPLIT', removal: 'REMOVAL', addition: true },
    });
  });

  it('comanda READY tambem conta como comecou', () => {
    const plan = planOrderAmendment({
      current: [item('a', 'calabresa')],
      requested: [line(0, 'portuguesa')],
      tickets: [{ id: 't1', stationId: KITCHEN, status: 'READY' }],
    });
    expect(plan.stations[0].paper).toEqual({
      kind: 'SPLIT',
      removal: 'REMOVAL',
      addition: true,
    });
  });

  it('so retirada: RETIRAR quando sobra item na praca, CANCELADO quando nao sobra', () => {
    const plan = planOrderAmendment({
      current: [
        item('a', 'pizza'),
        item('b', 'coca', { stationId: BAR }),
        item('c', 'guarana', { stationId: BAR }),
      ],
      requested: [line(0, 'coca', { stationId: BAR })],
      tickets: [],
    });
    const byStation = Object.fromEntries(
      plan.stations.map((station) => [station.stationId, station]),
    );
    expect(byStation[KITCHEN].paper).toEqual({
      kind: 'SPLIT',
      removal: 'CANCELLATION',
      addition: false,
    });
    expect(byStation[BAR].paper).toEqual({
      kind: 'SPLIT',
      removal: 'REMOVAL',
      addition: false,
    });
    expect(byStation[BAR].removedItemIds).toEqual(['c']);
  });

  it('quantidade a menos: retira o item inteiro e acrescenta a quantidade nova', () => {
    const plan = planOrderAmendment({
      current: [item('a', 'xsalada', { quantity: 2 })],
      requested: [line(0, 'xsalada', { quantity: 1 })],
      tickets: [],
    });
    expect(plan.removedItemIds).toEqual(['a']);
    expect(plan.additions).toEqual([{ lineIndex: 0, quantity: 1 }]);
    expect(plan.stations[0].paper).toEqual({ kind: 'REPLACEMENT' });
  });

  it('entre itens iguais, o pronto fica e o que nao ficou pronto sai', () => {
    const plan = planOrderAmendment({
      current: [
        item('cru', 'xsalada'),
        item('pronto', 'xsalada', { status: 'READY' }),
      ],
      requested: [line(0, 'xsalada', { quantity: 1 })],
      tickets: [],
    });
    expect(plan.keptItemIds).toEqual(['pronto']);
    expect(plan.removedItemIds).toEqual(['cru']);
  });

  it('complementos diferentes sao outro item: trocar o sabor retira e acrescenta', () => {
    const before = amendSignature('pizza', [
      { modifierId: 'calabresa', quantity: 1 },
      { modifierId: 'mussarela', quantity: 1 },
    ]);
    const sameOtherOrder = amendSignature('pizza', [
      { modifierId: 'mussarela' },
      { modifierId: 'calabresa', quantity: 1 },
    ]);
    expect(sameOtherOrder).toBe(before);
    const after = amendSignature('pizza', [
      { modifierId: 'portuguesa', quantity: 1 },
      { modifierId: 'mussarela', quantity: 1 },
    ]);
    const plan = planOrderAmendment({
      current: [item('a', 'pizza', { signature: before })],
      requested: [line(0, 'pizza', { signature: after })],
      tickets: [],
    });
    expect(plan.removedItemIds).toEqual(['a']);
    expect(plan.additions).toEqual([{ lineIndex: 0, quantity: 1 }]);
  });

  it('item sem praca (balcao) entra e sai sem papel de cozinha', () => {
    const plan = planOrderAmendment({
      current: [
        item('a', 'pizza'),
        item('b', 'agua', { stationId: null, status: 'DELIVERED' }),
      ],
      requested: [line(0, 'pizza'), line(1, 'suco', { stationId: null })],
      tickets: [],
    });
    expect(plan.removedItemIds).toEqual(['b']);
    expect(plan.additions).toEqual([{ lineIndex: 1, quantity: 1 }]);
    expect(plan.stations).toEqual([]);
  });

  it('sacola vazia (cancelar o pedido): cada praca recebe CANCELADO', () => {
    const plan = planOrderAmendment({
      current: [item('a', 'pizza'), item('b', 'coca', { stationId: BAR })],
      requested: [],
      tickets: [],
    });
    expect(plan.removedItemIds.sort()).toEqual(['a', 'b']);
    expect(plan.stations.map((station) => station.paper)).toEqual([
      { kind: 'SPLIT', removal: 'CANCELLATION', addition: false },
      { kind: 'SPLIT', removal: 'CANCELLATION', addition: false },
    ]);
  });

  it('item ja cancelado nao conta', () => {
    const plan = planOrderAmendment({
      current: [
        item('a', 'pizza'),
        item('x', 'pizza', { status: 'CANCELLED' }),
      ],
      requested: [line(0, 'pizza')],
      tickets: [],
    });
    expect(plan.unchanged).toBe(true);
  });
});
