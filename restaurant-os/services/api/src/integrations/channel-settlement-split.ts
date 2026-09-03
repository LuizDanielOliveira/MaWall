import type { IfoodSettlementItem } from './adapters/ifood.adapter';

/**
 * REPASSE NORMAL x REPASSE ANTECIPADO — a conciliacao que separa os dois.
 *
 * O relatorio financeiro do parceiro entrega os dois tipos no MESMO envelope
 * (`settlements[].closingItems[]`), e ate 03/09/2026 a tela somava tudo numa
 * lista so: o dono via "entrou X" sem saber quanto daquilo era dinheiro
 * antecipado nem quanto a antecipacao lhe custou. Um repasse antecipado tem
 * TRES numeros — valor original, taxa e valor antecipado — e eles precisam
 * existir e FECHAR (`original - taxa = antecipado`). Quando nao fecham, ou o
 * parceiro publicou numero errado, ou o nosso parser leu campo errado: nos
 * dois casos e o dinheiro do dono que esta em jogo, e o silencio e a pior
 * resposta possivel.
 *
 * Nucleo puro: sem Nest, sem Prisma, sem rede. Quem busca a pagina e quem
 * desenha a tabela chamam esta funcao e nada mais.
 *
 * COMO SE SABE QUE UMA LINHA E ANTECIPADA: pelos campos que SO a antecipacao
 * publica (`originalPaymentAmount`, `feeAmount`, `feePercentage`,
 * `originalPaymentDate`). Nao pelo texto de `type` — o rotulo do parceiro
 * muda por produto e por plano, e classificar dinheiro por substring de
 * rotulo e como o repositorio ja errou antes. Linha sem NENHUM desses campos
 * e repasse normal; e se ela veio ilegivel, entra como ilegivel no balde
 * normal, nunca como zero.
 */

/** Um balde da separacao (normal ou antecipado). */
export type SettlementBucket = {
  /** Linhas no balde. */
  count: number;
  /**
   * Soma do que a loja RECEBEU nas linhas legiveis. `null` quando nenhuma
   * linha do balde trouxe valor — somar zero afirmaria que nao entrou nada.
   */
  amountCents: number | null;
  /** Linhas do balde sem valor legivel (a tabela imprime "—" nelas). */
  unreadable: number;
};

/** O balde antecipado carrega, alem do recebido, o original e a TAXA. */
export type AnticipatedBucket = SettlementBucket & {
  /** Soma dos valores ORIGINAIS (o que cairia sem antecipar). */
  originalAmountCents: number | null;
  /** Soma do que a antecipacao CUSTOU. */
  feeCents: number | null;
};

/**
 * Uma linha antecipada cujos tres numeros nao fecham.
 * - `INCOMPLETE`: falta pelo menos um dos tres (nao da para conferir nada);
 * - `DOES_NOT_ADD_UP`: os tres existem e `original - taxa != antecipado`.
 */
export type SettlementMismatch = {
  reason: 'INCOMPLETE' | 'DOES_NOT_ADD_UP';
  type: string | null;
  paymentDate: string | null;
  originalAmountCents: number | null;
  feeCents: number | null;
  amountCents: number | null;
  /** `original - taxa - antecipado`. `null` quando falta numero. */
  differenceCents: number | null;
};

export type SettlementSplit = {
  regular: SettlementBucket;
  anticipated: AnticipatedBucket;
  /** Linhas antecipadas que nao fecham — sempre visiveis, nunca agregadas. */
  mismatches: SettlementMismatch[];
};

type SettlementLike = Pick<
  IfoodSettlementItem,
  | 'type'
  | 'amountCents'
  | 'paymentDate'
  | 'originalAmountCents'
  | 'feeCents'
  | 'feePercentage'
  | 'originalPaymentDate'
>;

/** A linha traz algum campo que SO a antecipacao publica. */
export function isAnticipatedSettlement(item: SettlementLike): boolean {
  return (
    item.originalAmountCents !== null ||
    item.feeCents !== null ||
    item.feePercentage !== null ||
    item.originalPaymentDate !== null
  );
}

/** Somador que distingue "nada legivel" (null) de "soma zero" (0). */
function addCents(total: number | null, value: number | null): number | null {
  if (value === null) return total;
  return (total ?? 0) + value;
}

export function splitSettlements(
  items: readonly SettlementLike[],
): SettlementSplit {
  const regular: SettlementBucket = {
    count: 0,
    amountCents: null,
    unreadable: 0,
  };
  const anticipated: AnticipatedBucket = {
    count: 0,
    amountCents: null,
    unreadable: 0,
    originalAmountCents: null,
    feeCents: null,
  };
  const mismatches: SettlementMismatch[] = [];

  for (const item of items) {
    if (!isAnticipatedSettlement(item)) {
      regular.count += 1;
      if (item.amountCents === null) regular.unreadable += 1;
      regular.amountCents = addCents(regular.amountCents, item.amountCents);
      continue;
    }
    anticipated.count += 1;
    if (item.amountCents === null) anticipated.unreadable += 1;
    anticipated.amountCents = addCents(
      anticipated.amountCents,
      item.amountCents,
    );
    anticipated.originalAmountCents = addCents(
      anticipated.originalAmountCents,
      item.originalAmountCents,
    );
    anticipated.feeCents = addCents(anticipated.feeCents, item.feeCents);

    // OS TRES PRECISAM EXISTIR E FECHAR. Sem tolerancia: os valores chegam em
    // reais com duas casas e viram centavos inteiros, entao qualquer diferenca
    // aqui e diferenca de verdade — e um centavo silenciado hoje e a licenca
    // para silenciar mil amanha.
    const { originalAmountCents, feeCents, amountCents } = item;
    if (
      originalAmountCents === null ||
      feeCents === null ||
      amountCents === null
    ) {
      mismatches.push({
        reason: 'INCOMPLETE',
        type: item.type,
        paymentDate: item.paymentDate,
        originalAmountCents,
        feeCents,
        amountCents,
        differenceCents: null,
      });
      continue;
    }
    const difference = originalAmountCents - feeCents - amountCents;
    if (difference !== 0) {
      mismatches.push({
        reason: 'DOES_NOT_ADD_UP',
        type: item.type,
        paymentDate: item.paymentDate,
        originalAmountCents,
        feeCents,
        amountCents,
        differenceCents: difference,
      });
    }
  }

  return { regular, anticipated, mismatches };
}
