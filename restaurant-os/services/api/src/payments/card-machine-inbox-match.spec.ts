import {
  matchCardMachineInbox,
  numeroDaMesa,
  type CardMachineInboxMatchInput,
  type InboxItemInput,
  type InboxManualTwin,
  type InboxMatch,
  type InboxTargetInput,
} from './card-machine-inbox-match';

/**
 * INB: o casamento da caixa de entrada da Point Mini, puro (secao 4.2). Cada
 * caso monta o banco de mentira que a leitura entregaria e afirma o que a
 * linha da tela oferece.
 */

const AGORA = new Date('2026-10-16T23:50:00.000Z');
const min = (n: number) => new Date(AGORA.getTime() - n * 60_000);

function item(
  itemId: string,
  amountCents: number,
  aprovadoHaMin: number,
  overrides: Partial<InboxItemInput> = {},
): InboxItemInput {
  return {
    itemId,
    amountCents,
    approvedAt: min(aprovadoHaMin),
    cardType: 'debit',
    tableHint: null,
    ...overrides,
  };
}

function mesa(
  billId: string,
  tableNumber: string,
  freeCents: number,
  overrides: Partial<InboxTargetInput> = {},
): InboxTargetInput {
  return {
    billId,
    billSplitId: null,
    kind: 'BILL',
    splitIndex: null,
    splitCount: null,
    remainingCents: freeCents,
    reservedCents: 0,
    freeCents,
    billStatus: 'PAYMENT_REQUESTED',
    tableNumber,
    tableSessionId: `sessao-${billId}`,
    requestedAt: min(5),
    openedAt: min(90),
    liveTerminal: false,
    ...overrides,
  };
}

function parte(
  billId: string,
  tableNumber: string,
  splitIndex: number,
  splitCount: number,
  freeCents: number,
): InboxTargetInput {
  return mesa(billId, tableNumber, freeCents, {
    billSplitId: `${billId}-p${splitIndex}`,
    kind: 'SPLIT',
    splitIndex,
    splitCount,
  });
}

function casar(
  overrides: Partial<CardMachineInboxMatchInput>,
): Map<string, InboxMatch> {
  const matches = matchCardMachineInbox({
    items: [],
    targets: [],
    ordersCharges: [],
    manualTwins: [],
    allowPartialPayments: true,
    now: AGORA,
    ...overrides,
  });
  return new Map(matches.map((match) => [match.itemId, match]));
}

/** O que a linha mostra: tipo e as mesas (ou partes) oferecidas. */
function linha(match: InboxMatch | undefined) {
  return [
    match?.matchKind,
    (match?.targets ?? []).map((target) =>
      target.billSplitId
        ? `Mesa ${target.tableNumber} parte ${target.splitIndex}/${target.splitCount}`
        : `Mesa ${target.tableNumber}`,
    ),
  ];
}

describe('caixa de entrada da Mini: casamento puro', () => {
  it('[S177] cartao de R$ 54,00 e uma unica conta pedida de R$ 54,00: Vincular a Mesa 7, candidato ao automatico', () => {
    const r = casar({
      items: [item('i1', 5_400, 2)],
      targets: [mesa('b7', '7', 5_400), mesa('b9', '9', 3_000)],
    });
    expect(linha(r.get('i1'))).toEqual(['EXACT_REQUESTED', ['Mesa 7']]);
    expect(r.get('i1')?.autoCandidate).toBe(true);
    expect(r.get('i1')?.hint).toBe(false);
  });

  it('[S181] conta dividida em 3 e tres cartoes: cada cartao fica com uma parte, nenhum automatico', () => {
    const r = casar({
      items: [item('c1', 2_834, 6), item('c2', 2_833, 4), item('c3', 2_833, 2)],
      targets: [
        parte('b7', '7', 1, 3, 2_834),
        parte('b7', '7', 2, 3, 2_833),
        parte('b7', '7', 3, 3, 2_833),
      ],
    });
    expect([
      linha(r.get('c1')),
      linha(r.get('c2')),
      linha(r.get('c3')),
    ]).toEqual([
      ['EXACT_PART', ['Mesa 7 parte 1/3']],
      ['EXACT_PART', ['Mesa 7 parte 2/3']],
      ['EXACT_PART', ['Mesa 7 parte 3/3']],
    ]);
    expect([...r.values()].some((match) => match.autoCandidate)).toBe(false);
  });

  it('[S182] dois cartoes que somam a conta pedida viram um grupo com lider e membro', () => {
    const r = casar({
      items: [item('a', 4_500, 6), item('b', 4_000, 3)],
      targets: [mesa('b7', '7', 8_500)],
    });
    expect(linha(r.get('a'))).toEqual(['SUM_GROUP', ['Mesa 7']]);
    expect(r.get('a')?.sumGroup).toEqual({
      leaderItemId: 'a',
      itemIds: ['a', 'b'],
      totalCents: 8_500,
      role: 'leader',
    });
    expect(r.get('b')?.sumGroup?.role).toBe('member');
  });

  it('[S182] a soma so vale para UMA conta: duas contas com o mesmo livre nao viram grupo', () => {
    const r = casar({
      items: [item('a', 4_500, 6), item('b', 4_000, 3)],
      targets: [mesa('b7', '7', 8_500), mesa('b12', '12', 8_500)],
    });
    expect(r.get('a')?.matchKind).not.toBe('SUM_GROUP');
    expect(r.get('b')?.matchKind).not.toBe('SUM_GROUP');
  });

  it('[S183] o Pix do QR ainda nao liquidou: R$ 24,00 cabe; liquidou, o mesmo cartao fecha a conta', () => {
    const cartao = [item('i1', 2_400, 3)];
    const antes = casar({ items: cartao, targets: [mesa('b7', '7', 5_400)] });
    expect(linha(antes.get('i1'))).toEqual(['FITS', ['Mesa 7']]);
    expect(antes.get('i1')?.missingCents).toBe(3_000);
    // Recalculado na leitura: o livre caiu para R$ 24,00 e a sugestao muda.
    const depois = casar({ items: cartao, targets: [mesa('b7', '7', 2_400)] });
    expect(linha(depois.get('i1'))).toEqual(['EXACT_REQUESTED', ['Mesa 7']]);
  });

  it('[S184] o caixa ja anotou debito de R$ 54,00 sem vinculo: Anexar comprovante', () => {
    const gemeo: InboxManualTwin = {
      paymentId: 'pay-manual',
      billId: 'b7',
      billSplitId: null,
      amountCents: 5_400,
      method: 'DEBIT_MACHINE',
      createdAt: min(1),
      tableNumber: '7',
      requestedAt: min(5),
    };
    const r = casar({
      items: [item('i1', 5_400, 3)],
      // A conta quitada a mao nao tem livre: nao e alvo de vinculo.
      targets: [mesa('b7', '7', 0)],
      manualTwins: [gemeo],
    });
    expect(r.get('i1')?.matchKind).toBe('MANUAL_TWIN');
    expect(r.get('i1')?.twin).toEqual({
      paymentId: 'pay-manual',
      billId: 'b7',
      billSplitId: null,
      tableNumber: '7',
      amountCents: 5_400,
    });
    // Credito anotado nao comprova cartao de debito.
    const credito = casar({
      items: [item('i1', 5_400, 3)],
      targets: [mesa('b7', '7', 0)],
      manualTwins: [{ ...gemeo, method: 'CREDIT_MACHINE' }],
    });
    expect(credito.get('i1')?.matchKind).toBe('NONE');
  });

  it('[S184] o gemeo so vale na conta PEDIDA em torno do cartao: registro de conta nunca pedida, ou pedida horas antes, nao e anexo', () => {
    const gemeo: InboxManualTwin = {
      paymentId: 'pay-manual',
      billId: 'b9',
      billSplitId: null,
      amountCents: 5_400,
      method: 'DEBIT_MACHINE',
      createdAt: min(1),
      tableNumber: '9',
      requestedAt: null,
    };
    const semPedido = casar({
      items: [item('i1', 5_400, 3)],
      targets: [mesa('b9', '9', 0)],
      manualTwins: [gemeo],
    });
    expect(semPedido.get('i1')?.matchKind).toBe('NONE');
    // Pedida 4 h antes do cartao: fora da janela de 3 h do pedido.
    const pedidaHaMuito = casar({
      items: [item('i1', 5_400, 3)],
      targets: [mesa('b9', '9', 0)],
      manualTwins: [{ ...gemeo, requestedAt: min(4 * 60) }],
    });
    expect(pedidaHaMuito.get('i1')?.matchKind).toBe('NONE');
    // Dois registros iguais: so o da conta pedida e o gemeo.
    const doisRegistros = casar({
      items: [item('i1', 5_400, 3)],
      targets: [mesa('b9', '9', 0), mesa('b7', '7', 0)],
      manualTwins: [
        { ...gemeo, createdAt: min(3) },
        {
          ...gemeo,
          paymentId: 'pay-da-mesa-7',
          billId: 'b7',
          tableNumber: '7',
          createdAt: min(1),
          requestedAt: min(10),
        },
      ],
    });
    expect(doisRegistros.get('i1')?.twin?.paymentId).toBe('pay-da-mesa-7');
  });

  it('[S185] valor menor que a unica conta pedida: cabe, faltam R$ 9,00; sem parcial na filial nao cabe', () => {
    const entrada = {
      items: [item('i1', 4_500, 3)],
      targets: [mesa('b7', '7', 5_400)],
    };
    const r = casar(entrada);
    expect(linha(r.get('i1'))).toEqual(['FITS', ['Mesa 7']]);
    expect(r.get('i1')?.missingCents).toBe(900);
    expect(
      casar({ ...entrada, allowPartialPayments: false }).get('i1')?.matchKind,
    ).toBe('NONE');
  });

  it('[S187] um cartao, duas contas pedidas com o mesmo livre: duvida com um chip por mesa', () => {
    const r = casar({
      items: [item('i1', 5_400, 2)],
      targets: [mesa('b7', '7', 5_400), mesa('b12', '12', 5_400)],
    });
    expect(r.get('i1')?.matchKind).toBe('AMBIGUOUS');
    expect(
      r
        .get('i1')
        ?.targets.map((target) => target.tableNumber)
        .sort(),
    ).toEqual(['12', '7']);
    expect(r.get('i1')?.autoCandidate).toBe(false);
  });

  it('[S188] dois cartoes iguais e duas contas iguais: os dois em duvida; vinculado um, o outro fica com a conta que sobrou', () => {
    const items = [item('x', 5_400, 4), item('y', 5_400, 2)];
    const antes = casar({
      items,
      targets: [mesa('b7', '7', 5_400), mesa('b12', '12', 5_400)],
    });
    expect(antes.get('x')?.matchKind).toBe('AMBIGUOUS');
    expect(antes.get('y')?.matchKind).toBe('AMBIGUOUS');
    // `x` foi vinculado a Mesa 7: ele sai da leitura e a Mesa 7 sai dos alvos.
    const depois = casar({
      items: [items[1]],
      targets: [mesa('b12', '12', 5_400)],
    });
    expect(linha(depois.get('y'))).toEqual(['EXACT_REQUESTED', ['Mesa 12']]);
  });

  it('dois cartoes iguais em 4 min e uma conta so: o mais antigo fica com a sugestao, o novo pede olho', () => {
    const r = casar({
      items: [item('velho', 5_400, 6), item('novo', 5_400, 2)],
      targets: [mesa('b7', '7', 5_400)],
    });
    expect(linha(r.get('velho'))).toEqual(['EXACT_REQUESTED', ['Mesa 7']]);
    expect(r.get('velho')?.autoCandidate).toBe(false);
    expect(r.get('novo')?.matchKind).toBe('DUPLICATE_SUSPECT');
    expect(r.get('novo')?.duplicateOf).toBe('velho');
  });

  it('[S190] pagamento sem nenhuma conta possivel: Escolher conta', () => {
    const r = casar({
      items: [item('i1', 5_400, 2)],
      targets: [mesa('b7', '7', 9_000, { requestedAt: null })],
      allowPartialPayments: false,
    });
    expect(linha(r.get('i1'))).toEqual(['NONE', []]);
  });

  it('[S191] cartao acima de toda conta pedida: acima, com quanto passou do maior livre', () => {
    const r = casar({
      items: [item('i1', 5_900, 2)],
      targets: [mesa('b7', '7', 5_400), mesa('b9', '9', 3_000)],
    });
    expect(linha(r.get('i1'))).toEqual(['OVER', ['Mesa 7', 'Mesa 9']]);
    expect(r.get('i1')?.overCents).toBe(500);
  });

  it('[S205] a dica "12" desfaz a duvida entre duas contas pedidas, e nunca e automatica', () => {
    const r = casar({
      items: [item('i1', 5_400, 2, { tableHint: '12' })],
      targets: [mesa('b7', '7', 5_400), mesa('b12', 'Mesa 12', 5_400)],
    });
    expect(linha(r.get('i1'))).toEqual(['EXACT_REQUESTED', ['Mesa Mesa 12']]);
    expect(r.get('i1')?.hint).toBe(true);
    expect(r.get('i1')?.autoCandidate).toBe(false);
  });

  it('[S205] a dica que contradiz a unica conta pedida vira duvida, a mesa da dica primeiro', () => {
    const r = casar({
      items: [item('i1', 5_400, 2, { tableHint: '012' })],
      targets: [
        mesa('b7', '7', 5_400),
        // A Mesa 12 nao esta pedida, mas e exata.
        mesa('b12', '12', 5_400, { requestedAt: null }),
      ],
    });
    expect(linha(r.get('i1'))).toEqual(['AMBIGUOUS', ['Mesa 12', 'Mesa 7']]);
  });

  it('[S223] a Mini cobrou o total do papel depois de um Pix do QR: acima do livre, nunca vinculado', () => {
    // R$ 184,90 de conta, R$ 46,23 ja pagos pelo QR: o livre e R$ 138,67.
    const r = casar({
      items: [item('i1', 18_490, 1)],
      targets: [mesa('b12', '12', 13_867)],
    });
    expect(linha(r.get('i1'))).toEqual(['OVER', ['Mesa 12']]);
    expect(r.get('i1')?.targets[0].freeCents).toBe(13_867);
    expect(r.get('i1')?.overCents).toBe(4_623);
  });

  it('[S197] cobranca da Smart pela Orders ainda viva, do mesmo valor: em espera, sem alvo e nunca automatica', () => {
    // A parte da Orders da S197 (passo 0) ate o PK-01 provar a referencia: a
    // conta pedida de mesmo valor seria o unico exato, e nao e oferecida.
    const r = casar({
      items: [item('i1', 5_400, 1)],
      targets: [mesa('b7', '7', 5_400)],
      ordersCharges: [
        {
          chargeId: 'charge-orders',
          amountCents: 5_400,
          dispatchedAt: min(2),
          terminalName: 'Salao 1',
        },
      ],
    });
    expect(linha(r.get('i1'))).toEqual(['TERMINAL_SUSPECT', []]);
    expect(r.get('i1')?.autoCandidate).toBe(false);
    expect(r.get('i1')?.suspect?.chargeId).toBe('charge-orders');
    // Valor diferente da cobranca viva: o cartao e da Mini e casa normalmente.
    const outroValor = casar({
      items: [item('i1', 5_400, 1)],
      targets: [mesa('b7', '7', 5_400)],
      ordersCharges: [
        {
          chargeId: 'charge-orders',
          amountCents: 3_000,
          dispatchedAt: min(2),
          terminalName: 'Salao 1',
        },
      ],
    });
    expect(linha(outroValor.get('i1'))).toEqual([
      'EXACT_REQUESTED',
      ['Mesa 7'],
    ]);
  });

  it('[S233] mesmo valor de uma cobranca Orders viva: em espera, sem sugestao, e a outra mesa nao e tocada', () => {
    const r = casar({
      items: [item('i1', 5_400, 1)],
      targets: [mesa('b7', '7', 5_400)],
      ordersCharges: [
        {
          chargeId: 'charge-smart',
          amountCents: 5_400,
          dispatchedAt: min(2),
          terminalName: 'Salao 1',
        },
      ],
    });
    expect(linha(r.get('i1'))).toEqual(['TERMINAL_SUSPECT', []]);
    expect(r.get('i1')?.suspect).toEqual({
      chargeId: 'charge-smart',
      terminalName: 'Salao 1',
    });
    expect(r.get('i1')?.autoCandidate).toBe(false);
    // Cartao aprovado bem antes do envio da Smart nao e dela.
    const antes = casar({
      items: [item('i1', 5_400, 10)],
      targets: [mesa('b7', '7', 5_400)],
      ordersCharges: [
        {
          chargeId: 'charge-smart',
          amountCents: 5_400,
          dispatchedAt: min(2),
          terminalName: 'Salao 1',
        },
      ],
    });
    expect(antes.get('i1')?.matchKind).toBe('EXACT_REQUESTED');
  });

  it('descarta conta aberta depois do cartao e conta com cobranca viva no alvo', () => {
    const r = casar({
      items: [item('i1', 5_400, 30)],
      targets: [
        mesa('b7', '7', 5_400, { openedAt: min(20) }),
        mesa('b9', '9', 5_400, { liveTerminal: true }),
        mesa('b12', '12', 5_400, { requestedAt: min(40) }),
      ],
    });
    expect(linha(r.get('i1'))).toEqual(['EXACT_REQUESTED', ['Mesa 12']]);
  });

  it('conta pedida fora da janela de 3 h nao e "pedida": exato aberto, sem automatico', () => {
    const r = casar({
      items: [item('i1', 5_400, 2)],
      targets: [mesa('b7', '7', 5_400, { requestedAt: min(4 * 60) })],
    });
    expect(linha(r.get('i1'))).toEqual(['EXACT_OPEN', ['Mesa 7']]);
    expect(r.get('i1')?.autoCandidate).toBe(false);
  });

  it('conta sem mesa (balcao, entrega) e alvo: no maximo exato aberto, e tira o automatico da mesa de mesmo valor', () => {
    const entrega = mesa('bd', '', 5_400, {
      tableNumber: null,
      tableSessionId: null,
      requestedAt: null,
      billStatus: 'OPEN',
      channel: 'DELIVERY',
      orderCode: 'D-104',
    });
    // Sozinha: o motoboy cobrou a entrega na Mini.
    const so = casar({ items: [item('i1', 5_400, 2)], targets: [entrega] });
    expect(so.get('i1')?.matchKind).toBe('EXACT_OPEN');
    expect(so.get('i1')?.autoCandidate).toBe(false);
    expect(so.get('i1')?.targets[0]).toMatchObject({
      billId: 'bd',
      tableNumber: null,
      channel: 'DELIVERY',
      orderCode: 'D-104',
      requestedAt: null,
    });
    // Com a Mesa 7 pedida do mesmo valor: a mesa pedida ainda e a sugestao,
    // mas a entrega exata na filial tira o automatico (|E| = 2).
    const junto = casar({
      items: [item('i1', 5_400, 2)],
      targets: [mesa('b7', '7', 5_400), entrega],
    });
    expect(linha(junto.get('i1'))).toEqual(['EXACT_REQUESTED', ['Mesa 7']]);
    expect(junto.get('i1')?.autoCandidate).toBe(false);
    // Duas contas sem mesa do mesmo valor: duvida, nunca automatico.
    const duas = casar({
      items: [item('i1', 5_400, 2)],
      targets: [entrega, { ...entrega, billId: 'bb', channel: 'COUNTER' }],
    });
    expect(duas.get('i1')?.matchKind).toBe('AMBIGUOUS');
    expect(duas.get('i1')?.autoCandidate).toBe(false);
  });

  it('a ordem da tela: espera da Smart, duvida, duplicado e acima antes dos exatos, e nada por ultimo', () => {
    const matches = matchCardMachineInbox({
      items: [
        item('nada', 777, 50),
        item('exato', 5_400, 40),
        item('acima', 9_999, 30),
        item('duvida', 3_000, 20),
        item('smart', 1_234, 10),
      ],
      // Pedidas ha uma hora: dentro da janela de todos os cartoes.
      targets: [
        mesa('b7', '7', 5_400, { requestedAt: min(60) }),
        mesa('b8', '8', 3_000, { requestedAt: min(60) }),
        mesa('b9', '9', 3_000, { requestedAt: min(60) }),
      ],
      ordersCharges: [
        {
          chargeId: 'c',
          amountCents: 1_234,
          dispatchedAt: min(11),
          terminalName: null,
        },
      ],
      manualTwins: [],
      allowPartialPayments: false,
      now: AGORA,
    });
    expect(matches.map((match) => match.itemId)).toEqual([
      'smart',
      'duvida',
      'acima',
      'exato',
      'nada',
    ]);
  });

  it('o numero da mesa no codigo dela, para a dica', () => {
    expect(numeroDaMesa('7')).toBe('7');
    expect(numeroDaMesa('07')).toBe('7');
    expect(numeroDaMesa('Mesa 12')).toBe('12');
    expect(numeroDaMesa('M-3')).toBe('3');
    expect(numeroDaMesa('0')).toBe('0');
    expect(numeroDaMesa('Varanda')).toBeNull();
    expect(numeroDaMesa('1234')).toBeNull();
    expect(numeroDaMesa(null)).toBeNull();
  });
});
