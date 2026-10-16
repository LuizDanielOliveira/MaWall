/**
 * O CASAMENTO DA CAIXA DE ENTRADA DA POINT MINI (especificacao-v2, secao 4.2).
 *
 * Funcao PURA: tudo o que ela sabe vem do banco, lido por quem a chama (itens
 * abertos, alvos com o livre de cada um, cobrancas Orders vivas, registros
 * manuais de cartao sem comprovante). Nenhuma rede, nenhum relogio proprio
 * (`now` entra), nenhuma escrita. A sugestao NUNCA e gravada: e recalculada a
 * cada leitura, e muda sozinha quando a conta muda (um Pix que liquida, uma
 * divisao, outra linha vinculada).
 *
 * Passos por item (valor `a`, aprovado em `t`):
 *   0. Pode ser da Smart? Mesmo valor de uma cobranca Orders viva da filial e
 *      `t` desde 60 s antes do envio: TERMINAL_SUSPECT, nada mais se decide
 *      (ate o PK-01 provar que o pagamento da order herda a referencia).
 *   1. Descarta alvo aberto depois de `t + 2 min` e alvo com cobranca viva (a
 *      guarda do registro recusaria o vinculo).
 *   2. Exatos E (livre = a, um por conta: as partes iguais de uma mesma conta
 *      sao a mesma conta, e cada cartao fica com uma parte) e pedidos R (conta
 *      pedida entre `t - 3 h` e `t + 10 min`).
 *   3. Dica H: as contas da mesa que a descricao do pagamento citou.
 *   4. A tabela da secao 4.2 decide; sem exato: anexo a registro manual, soma
 *      de cartoes, "cabe", "acima" ou nada.
 *   5. A ordem da tela: o que pede olho primeiro.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import type {
  BillPaymentTarget,
  BillPaymentTargetKind,
} from '../bills/bill-payment-targets';

/** Ate quando um pagamento da Mini pode ser vinculado (o mesmo do vinculo). */
export const CARD_MACHINE_INBOX_MAX_AGE_MS = 12 * 3_600_000;
/** A Smart pode ter cobrado um pouco antes do carimbo do envio. */
const SMART_SUSPECT_LEAD_MS = 60_000;
/** Conta aberta depois do pagamento nao e dele (com folga de relogio). */
const OPENED_AFTER_TOLERANCE_MS = 2 * 60_000;
/** Janela da conta "pedida" em torno do pagamento. */
const REQUESTED_BEFORE_MS = 3 * 3_600_000;
const REQUESTED_AFTER_MS = 10 * 60_000;
/** Dois cartoes iguais no mesmo alvo dentro disto: o novo e suspeito. */
const DUPLICATE_WINDOW_MS = 10 * 60_000;
/** Cartoes que somam uma conta: 2 a 4, dentro de 20 min. */
const SUM_WINDOW_MS = 20 * 60_000;
const SUM_MAX_ITEMS = 4;
/** Teto de itens na busca da soma: combinacao de 4 entre 40 ja e 91 mil. */
const SUM_MAX_CANDIDATES = 40;
/** O registro manual vem DEPOIS do cartao: ate 3 h depois, 10 min antes. */
const TWIN_BEFORE_MS = 10 * 60_000;
const TWIN_AFTER_MS = 3 * 3_600_000;
/** Outro cartao de mesmo valor perto disto tira o automatico (secao 4.3). */
const AUTO_SIBLING_WINDOW_MS = 15 * 60_000;
/** Quantos chips a linha mostra numa duvida. */
const MAX_CHIPS = 3;

export type CardMachineInboxMatchKind =
  | 'TERMINAL_SUSPECT'
  | 'EXACT_REQUESTED'
  | 'AMBIGUOUS'
  | 'EXACT_OPEN'
  | 'EXACT_PART'
  | 'DUPLICATE_SUSPECT'
  | 'MANUAL_TWIN'
  | 'SUM_GROUP'
  | 'FITS'
  | 'OVER'
  | 'NONE';

export type InboxCardType = 'credit' | 'debit' | 'prepaid';

export type InboxItemInput = {
  itemId: string;
  amountCents: number;
  approvedAt: Date;
  cardType: InboxCardType;
  /** 1 a 3 digitos da descricao do pagamento, ou nulo. */
  tableHint: string | null;
  /** O automatico (PK-31) ja comecou a contar para este item. */
  autoLinkEligibleAt?: Date | null;
};

/** Um alvo com o que a mesa sabe dele. */
export type InboxTargetInput = BillPaymentTarget & {
  billStatus: string;
  /** Nulo na conta sem mesa (balcao, entrega): ela nunca e "pedida". */
  tableNumber: string | null;
  tableSessionId: string | null;
  /** O canal da conta (`OrderChannel`): a tela nomeia a conta sem mesa. */
  channel?: string | null;
  /** O codigo do pedido da conta sem mesa (balcao, entrega), se houver. */
  orderCode?: string | null;
  /** Quando a conta foi pedida pela ultima vez; nulo se nao esta pedida. */
  requestedAt: Date | null;
  openedAt: Date;
  /**
   * Ha cobranca viva neste alvo (Smart, Pix da equipe)? A guarda do registro
   * (`bills.service.ts`, `registerPaymentInternal`) recusaria o vinculo.
   */
  liveTerminal: boolean;
};

/** Cobranca Orders viva (ou em vigia) da filial, para o passo 0. */
export type InboxOrdersCharge = {
  chargeId: string;
  amountCents: number;
  dispatchedAt: Date;
  terminalName: string | null;
};

/** "Debito/Credito na maquininha" anotado a mao, sem comprovante. */
export type InboxManualTwin = {
  paymentId: string;
  billId: string;
  billSplitId: string | null;
  amountCents: number;
  method: 'DEBIT_MACHINE' | 'CREDIT_MACHINE';
  createdAt: Date;
  tableNumber: string | null;
  /**
   * Quando a conta do registro foi pedida pela ultima vez (nulo se nunca, ou
   * se a conta nao tem mesa). O gemeo so vale na conta PEDIDA em torno do
   * cartao (secao 4.2: "o alvo pedido tem manualTwin"); a conta ja quitada
   * pelo proprio registro conta, porque o pedido aconteceu antes dele.
   */
  requestedAt: Date | null;
};

export type InboxMatchTarget = {
  billId: string;
  billSplitId: string | null;
  kind: BillPaymentTargetKind;
  splitIndex: number | null;
  splitCount: number | null;
  tableNumber: string | null;
  channel: string | null;
  orderCode: string | null;
  requestedAt: string | null;
  remainingCents: number;
  freeCents: number;
};

export type InboxMatch = {
  itemId: string;
  matchKind: CardMachineInboxMatchKind;
  /**
   * EXACT_*: o alvo; AMBIGUOUS: um chip por alvo (ate 3, a dica primeiro);
   * FITS: os alvos que cabem (o que menos falta primeiro); OVER: os alvos
   * pedidos (o maior livre primeiro); MANUAL_TWIN: o alvo do registro.
   */
  targets: InboxMatchTarget[];
  /** A dica de mesa decidiu entre exatos pedidos. Nunca automatico. */
  hint: boolean;
  /** FITS: quanto ainda falta no primeiro alvo depois deste cartao. */
  missingCents: number | null;
  /** OVER: quanto o cartao passa do maior livre pedido. */
  overCents: number | null;
  /** DUPLICATE_SUSPECT: o item mais antigo que ficou com a sugestao. */
  duplicateOf: string | null;
  sumGroup: {
    leaderItemId: string;
    itemIds: string[];
    totalCents: number;
    role: 'leader' | 'member';
  } | null;
  twin: {
    paymentId: string;
    billId: string;
    billSplitId: string | null;
    tableNumber: string | null;
    amountCents: number;
  } | null;
  /** TERMINAL_SUSPECT: a cobranca Orders de mesmo valor. */
  suspect: { chargeId: string; terminalName: string | null } | null;
  /**
   * As condicoes estaticas do automatico (secao 4.3) valem: exato pedido sem
   * dica, uma conta exata na filial inteira, nenhum outro cartao de mesmo
   * valor em 15 min e o alvo sem registro manual de mesmo valor. A espera de
   * 20 s, o "Nao vincular" e a releitura sao do executor (PK-31).
   */
  autoCandidate: boolean;
};

export type CardMachineInboxMatchInput = {
  items: readonly InboxItemInput[];
  targets: readonly InboxTargetInput[];
  ordersCharges: readonly InboxOrdersCharge[];
  manualTwins: readonly InboxManualTwin[];
  /** Sem parcial na filial, "cabe" nao e vinculavel: o registro recusaria. */
  allowPartialPayments: boolean;
  now: Date;
};

/**
 * O numero da mesa no codigo dela ("7", "07", "Mesa 7", "M-7"), ou nulo. A
 * dica so serve quando os dois lados dizem o mesmo numero.
 */
export function numeroDaMesa(code: string | null): string | null {
  if (!code) return null;
  const achado = /^(?:mesa\s*|m\s*-?\s*)?0*(\d{1,3})$/i.exec(code.trim());
  return achado ? achado[1] : null;
}

function dicaNormalizada(hint: string | null): string | null {
  if (!hint || !/^\d{1,3}$/.test(hint)) return null;
  return hint.replace(/^0+(?=\d)/, '');
}

function chaveDoAlvo(target: { billId: string; billSplitId: string | null }) {
  return `${target.billId}:${target.billSplitId ?? '-'}`;
}

function paraTela(target: InboxTargetInput): InboxMatchTarget {
  return {
    billId: target.billId,
    billSplitId: target.billSplitId,
    kind: target.kind,
    splitIndex: target.splitIndex,
    splitCount: target.splitCount,
    tableNumber: target.tableNumber,
    channel: target.channel ?? null,
    orderCode: target.orderCode ?? null,
    requestedAt: target.requestedAt?.toISOString() ?? null,
    remainingCents: target.remainingCents,
    freeCents: target.freeCents,
  };
}

function pedido(target: { requestedAt: Date | null }, t: number): boolean {
  if (!target.requestedAt) return false;
  const pedidoEm = target.requestedAt.getTime();
  return (
    pedidoEm >= t - REQUESTED_BEFORE_MS && pedidoEm <= t + REQUESTED_AFTER_MS
  );
}

function vazio(
  itemId: string,
  matchKind: CardMachineInboxMatchKind,
): InboxMatch {
  return {
    itemId,
    matchKind,
    targets: [],
    hint: false,
    missingCents: null,
    overCents: null,
    duplicateOf: null,
    sumGroup: null,
    twin: null,
    suspect: null,
    autoCandidate: false,
  };
}

function cartaoCasaComMetodo(
  cardType: InboxCardType,
  method: InboxManualTwin['method'],
): boolean {
  return cardType === 'credit'
    ? method === 'CREDIT_MACHINE'
    : method === 'DEBIT_MACHINE';
}

function porAprovacao(a: InboxItemInput, b: InboxItemInput) {
  return (
    a.approvedAt.getTime() - b.approvedAt.getTime() ||
    (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0)
  );
}

/** Rank da secao 4.2, passo 5: o que pede olho primeiro. */
function rank(match: InboxMatch, item: InboxItemInput): number {
  switch (match.matchKind) {
    case 'TERMINAL_SUSPECT':
      return 0;
    case 'AMBIGUOUS':
      return 1;
    case 'DUPLICATE_SUSPECT':
      return 2;
    case 'OVER':
      return 3;
    case 'EXACT_REQUESTED':
      return match.autoCandidate && item.autoLinkEligibleAt ? 4 : 5;
    case 'EXACT_OPEN':
    case 'EXACT_PART':
      return 5;
    case 'SUM_GROUP':
      return 6;
    case 'MANUAL_TWIN':
      return 7;
    case 'FITS':
      return 8;
    case 'NONE':
      return 9;
  }
}

/**
 * Os grupos de 2 a 4 cartoes, dentro de 20 min, cuja soma e o livre de UMA
 * conta pedida (e de uma so: duas contas com o mesmo livre e duvida, e duvida
 * nao vira sugestao). Guloso pelo mais antigo, grupos menores primeiro.
 */
function gruposDeSoma(
  sobras: InboxItemInput[],
  pedidos: (t: number) => InboxTargetInput[],
): Array<{ itens: InboxItemInput[]; alvo: InboxTargetInput }> {
  const candidatos = [...sobras]
    .sort(porAprovacao)
    .slice(0, SUM_MAX_CANDIDATES);
  const usados = new Set<string>();
  const grupos: Array<{ itens: InboxItemInput[]; alvo: InboxTargetInput }> = [];
  const tentar = (
    inicio: number,
    escolhidos: InboxItemInput[],
    tamanho: number,
  ): InboxItemInput[] | null => {
    if (escolhidos.length === tamanho) return escolhidos;
    for (let i = inicio; i < candidatos.length; i += 1) {
      const item = candidatos[i];
      if (usados.has(item.itemId)) continue;
      if (
        escolhidos.length > 0 &&
        item.approvedAt.getTime() - escolhidos[0].approvedAt.getTime() >
          SUM_WINDOW_MS
      ) {
        break;
      }
      const achado = tentar(i + 1, [...escolhidos, item], tamanho);
      if (achado && alvoUnicoDaSoma(achado)) return achado;
    }
    return null;
  };
  const alvoUnicoDaSoma = (itens: InboxItemInput[]) => {
    const soma = itens.reduce((total, item) => total + item.amountCents, 0);
    const ultimo = itens[itens.length - 1].approvedAt.getTime();
    const alvos = pedidos(ultimo).filter((target) => target.freeCents === soma);
    return new Set(alvos.map((target) => target.billId)).size === 1
      ? alvos[0]
      : null;
  };
  for (let i = 0; i < candidatos.length; i += 1) {
    const lider = candidatos[i];
    if (usados.has(lider.itemId)) continue;
    for (let tamanho = 2; tamanho <= SUM_MAX_ITEMS; tamanho += 1) {
      const itens = tentar(i + 1, [lider], tamanho);
      const alvo = itens ? alvoUnicoDaSoma(itens) : null;
      if (itens && alvo) {
        for (const item of itens) usados.add(item.itemId);
        grupos.push({ itens, alvo });
        break;
      }
    }
  }
  return grupos;
}

export function matchCardMachineInbox(
  input: CardMachineInboxMatchInput,
): InboxMatch[] {
  const now = input.now.getTime();
  const items = [...input.items].sort(porAprovacao);
  const result = new Map<string, InboxMatch>();
  /** Partes ja dadas a um cartao mais antigo nesta passada. */
  const partesDadas = new Set<string>();
  /** Alvo unico de cada item com exato, para a regra do duplicado. */
  const alvoExato = new Map<string, InboxTargetInput>();
  /** Quantas contas exatas cada item viu (para o automatico). */
  const exatosPorItem = new Map<string, number>();

  const candidatosDe = (t: number) =>
    input.targets.filter(
      (target) =>
        target.openedAt.getTime() <= t + OPENED_AFTER_TOLERANCE_MS &&
        !target.liveTerminal &&
        target.freeCents > 0,
    );
  const pedidosEm = (t: number) =>
    candidatosDe(t).filter((target) => pedido(target, t));

  const semExato: InboxItemInput[] = [];
  for (const item of items) {
    const a = item.amountCents;
    const t = item.approvedAt.getTime();

    // Passo 0: pode ser da Smart.
    const suspeita = input.ordersCharges.find(
      (charge) =>
        charge.amountCents === a &&
        t >= charge.dispatchedAt.getTime() - SMART_SUSPECT_LEAD_MS &&
        t <= now,
    );
    if (suspeita) {
      result.set(item.itemId, {
        ...vazio(item.itemId, 'TERMINAL_SUSPECT'),
        suspect: {
          chargeId: suspeita.chargeId,
          terminalName: suspeita.terminalName,
        },
      });
      continue;
    }

    // Passos 1 e 2: um exato por conta. Numa conta dividida em partes iguais,
    // cada cartao fica com a primeira parte de mesmo valor que um cartao mais
    // antigo ainda nao tomou.
    const candidatos = candidatosDe(t);
    const porConta = new Map<string, InboxTargetInput[]>();
    for (const target of candidatos) {
      if (target.freeCents !== a) continue;
      const lista = porConta.get(target.billId) ?? [];
      lista.push(target);
      porConta.set(target.billId, lista);
    }
    const exatos: InboxTargetInput[] = [];
    for (const lista of porConta.values()) {
      exatos.push(
        lista.find((target) => !partesDadas.has(chaveDoAlvo(target))) ??
          lista[0],
      );
    }
    exatosPorItem.set(item.itemId, exatos.length);
    const pedidosExatos = exatos.filter((target) => pedido(target, t));

    // Passo 3: a dica.
    const dica = dicaNormalizada(item.tableHint);
    const daMesa = (target: InboxTargetInput) =>
      dica !== null && numeroDaMesa(target.tableNumber) === dica;
    const chips = (lista: InboxTargetInput[]) =>
      [...lista]
        .sort(
          (x, y) =>
            Number(daMesa(y)) - Number(daMesa(x)) ||
            (y.requestedAt?.getTime() ?? 0) - (x.requestedAt?.getTime() ?? 0) ||
            y.openedAt.getTime() - x.openedAt.getTime(),
        )
        .slice(0, MAX_CHIPS)
        .map(paraTela);

    const exato = (
      target: InboxTargetInput,
      kind: CardMachineInboxMatchKind,
      hint: boolean,
    ) => {
      partesDadas.add(chaveDoAlvo(target));
      alvoExato.set(item.itemId, target);
      result.set(item.itemId, {
        ...vazio(item.itemId, target.kind === 'SPLIT' ? 'EXACT_PART' : kind),
        targets: [paraTela(target)],
        hint,
      });
    };

    // Passo 4: a tabela.
    if (pedidosExatos.length === 1) {
      const unico = pedidosExatos[0];
      const contradiz =
        dica !== null &&
        !daMesa(unico) &&
        exatos.some((target) => daMesa(target));
      if (!contradiz) {
        exato(unico, 'EXACT_REQUESTED', false);
      } else {
        result.set(item.itemId, {
          ...vazio(item.itemId, 'AMBIGUOUS'),
          targets: chips([unico, ...exatos.filter(daMesa)]),
        });
      }
      continue;
    }
    if (pedidosExatos.length >= 2) {
      const daDica = pedidosExatos.filter(daMesa);
      if (daDica.length === 1) {
        exato(daDica[0], 'EXACT_REQUESTED', true);
      } else {
        result.set(item.itemId, {
          ...vazio(item.itemId, 'AMBIGUOUS'),
          targets: chips(pedidosExatos),
        });
      }
      continue;
    }
    if (exatos.length >= 2) {
      result.set(item.itemId, {
        ...vazio(item.itemId, 'AMBIGUOUS'),
        targets: chips(exatos),
      });
      continue;
    }
    if (exatos.length === 1) {
      exato(exatos[0], 'EXACT_OPEN', false);
      continue;
    }
    semExato.push(item);
  }

  // O duplicado: outro cartao de mesmo valor, ate 10 min, no MESMO alvo
  // unico. O mais antigo fica com a sugestao; o novo pede olho.
  for (const item of items) {
    const alvo = alvoExato.get(item.itemId);
    if (!alvo) continue;
    const anterior = items.find(
      (outro) =>
        outro.itemId !== item.itemId &&
        porAprovacao(outro, item) < 0 &&
        outro.amountCents === item.amountCents &&
        item.approvedAt.getTime() - outro.approvedAt.getTime() <=
          DUPLICATE_WINDOW_MS &&
        alvoExato.get(outro.itemId) !== undefined &&
        chaveDoAlvo(alvoExato.get(outro.itemId)!) === chaveDoAlvo(alvo) &&
        result.get(outro.itemId)?.matchKind !== 'DUPLICATE_SUSPECT',
    );
    if (anterior) {
      result.set(item.itemId, {
        ...vazio(item.itemId, 'DUPLICATE_SUSPECT'),
        duplicateOf: anterior.itemId,
      });
    }
  }

  // Sem exato: o registro manual que este cartao comprova. So o de uma conta
  // pedida na janela do cartao (a mesma do exato pedido): o registro de uma
  // conta que ninguem pediu, ou pedida horas antes, e de outro cartao.
  const gemeosDados = new Set<string>();
  const semGemeo: InboxItemInput[] = [];
  for (const item of semExato) {
    const t = item.approvedAt.getTime();
    const gemeo = input.manualTwins
      .filter(
        (twin) =>
          !gemeosDados.has(twin.paymentId) &&
          twin.amountCents === item.amountCents &&
          pedido(twin, t) &&
          cartaoCasaComMetodo(item.cardType, twin.method) &&
          twin.createdAt.getTime() >= t - TWIN_BEFORE_MS &&
          twin.createdAt.getTime() <= t + TWIN_AFTER_MS,
      )
      .sort(
        (x, y) =>
          Math.abs(x.createdAt.getTime() - t) -
          Math.abs(y.createdAt.getTime() - t),
      )[0];
    if (!gemeo) {
      semGemeo.push(item);
      continue;
    }
    gemeosDados.add(gemeo.paymentId);
    result.set(item.itemId, {
      ...vazio(item.itemId, 'MANUAL_TWIN'),
      twin: {
        paymentId: gemeo.paymentId,
        billId: gemeo.billId,
        billSplitId: gemeo.billSplitId,
        tableNumber: gemeo.tableNumber,
        amountCents: gemeo.amountCents,
      },
    });
  }

  // Cartoes que, juntos, fecham uma conta pedida.
  const naSoma = new Set<string>();
  for (const grupo of gruposDeSoma(semGemeo, pedidosEm)) {
    const lider = grupo.itens[0];
    const totalCents = grupo.itens.reduce(
      (total, item) => total + item.amountCents,
      0,
    );
    for (const item of grupo.itens) {
      naSoma.add(item.itemId);
      result.set(item.itemId, {
        ...vazio(item.itemId, 'SUM_GROUP'),
        targets: [paraTela(grupo.alvo)],
        sumGroup: {
          leaderItemId: lider.itemId,
          itemIds: grupo.itens.map((membro) => membro.itemId),
          totalCents,
          role: item.itemId === lider.itemId ? 'leader' : 'member',
        },
      });
    }
  }

  // Cabe, acima ou nada.
  for (const item of semGemeo) {
    if (naSoma.has(item.itemId)) continue;
    const a = item.amountCents;
    const pedidos = pedidosEm(item.approvedAt.getTime());
    const cabem = pedidos
      .filter((target) => target.freeCents > a)
      .sort(
        (x, y) =>
          x.freeCents - y.freeCents ||
          (y.requestedAt?.getTime() ?? 0) - (x.requestedAt?.getTime() ?? 0),
      );
    if (input.allowPartialPayments && cabem.length > 0) {
      result.set(item.itemId, {
        ...vazio(item.itemId, 'FITS'),
        targets: cabem.slice(0, MAX_CHIPS).map(paraTela),
        missingCents: cabem[0].freeCents - a,
      });
      continue;
    }
    if (pedidos.length > 0 && pedidos.every((target) => target.freeCents < a)) {
      const maiores = [...pedidos].sort((x, y) => y.freeCents - x.freeCents);
      result.set(item.itemId, {
        ...vazio(item.itemId, 'OVER'),
        targets: maiores.slice(0, MAX_CHIPS).map(paraTela),
        overCents: a - maiores[0].freeCents,
      });
      continue;
    }
    result.set(item.itemId, vazio(item.itemId, 'NONE'));
  }

  // O automatico: so as condicoes que a leitura sabe responder.
  for (const item of items) {
    const match = result.get(item.itemId);
    if (!match || match.matchKind !== 'EXACT_REQUESTED' || match.hint) continue;
    const alvo = alvoExato.get(item.itemId);
    const vizinho = items.some(
      (outro) =>
        outro.itemId !== item.itemId &&
        outro.amountCents === item.amountCents &&
        Math.abs(outro.approvedAt.getTime() - item.approvedAt.getTime()) <=
          AUTO_SIBLING_WINDOW_MS,
    );
    const gemeoNoAlvo = input.manualTwins.some(
      (twin) =>
        alvo !== undefined &&
        twin.billId === alvo.billId &&
        twin.billSplitId === alvo.billSplitId &&
        twin.amountCents === item.amountCents,
    );
    match.autoCandidate =
      exatosPorItem.get(item.itemId) === 1 &&
      alvo !== undefined &&
      !alvo.liveTerminal &&
      !vizinho &&
      !gemeoNoAlvo;
  }

  // Passo 5: a ordem da tela. Na soma, o grupo anda junto, o lider primeiro.
  const porId = new Map(items.map((item) => [item.itemId, item]));
  const chaveDeOrdem = (
    match: InboxMatch,
  ): [number, number, number, string] => {
    const item = porId.get(match.itemId)!;
    const lider = match.sumGroup
      ? (porId.get(match.sumGroup.leaderItemId) ?? item)
      : item;
    return [
      rank(match, item),
      lider.approvedAt.getTime(),
      match.sumGroup?.role === 'member' ? 1 : 0,
      `${item.approvedAt.toISOString()}:${item.itemId}`,
    ];
  };
  return [...result.values()].sort((x, y) => {
    const a = chaveDeOrdem(x);
    const b = chaveDeOrdem(y);
    return (
      a[0] - b[0] ||
      a[1] - b[1] ||
      a[2] - b[2] ||
      (a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0)
    );
  });
}
