import {
  isAnticipatedSettlement,
  splitSettlements,
} from './channel-settlement-split';
import type { IfoodSettlementItem } from './adapters/ifood.adapter';

/**
 * A CONCILIACAO QUE SEPARA REPASSE NORMAL DE REPASSE ANTECIPADO.
 *
 * Ate 03/09/2026 os dois viviam na mesma soma: o dono lia "entrou X" sem
 * saber quanto era dinheiro antecipado nem quanto a antecipacao lhe custou.
 * O que este spec prende: os dois baldes separados, a TAXA visivel, e a
 * conferencia dos tres numeros da antecipacao (`original - taxa =
 * antecipado`) — quando nao fecham, a linha aparece nomeada, nunca some.
 */

const item = (
  over: Partial<IfoodSettlementItem> = {},
): IfoodSettlementItem => ({
  id: null,
  type: null,
  product: 'IFOOD',
  status: 'SUCCEED',
  amountCents: null,
  paymentDate: null,
  account: null,
  calculationStartDate: null,
  calculationEndDate: null,
  originalAmountCents: null,
  feeCents: null,
  feePercentage: null,
  originalPaymentDate: null,
  ...over,
});

/** O exemplo numerico da doc "API Antecipation" (7780.48 / 1.49% / 115.93). */
const antecipado = (over: Partial<IfoodSettlementItem> = {}) =>
  item({
    type: 'REPASSE_ANTECIPADO_SEMANAL',
    amountCents: 766455,
    paymentDate: '2025-01-08',
    originalAmountCents: 778048,
    feeCents: 11593,
    feePercentage: 1.49,
    originalPaymentDate: '2025-01-29',
    ...over,
  });

const normal = (over: Partial<IfoodSettlementItem> = {}) =>
  item({
    type: 'REPASSE_SEMANAL',
    amountCents: 8464009,
    paymentDate: '2024-07-10',
    ...over,
  });

describe('splitSettlements', () => {
  it('carga com OS DOIS casos: cada um no seu balde, com a taxa visivel', () => {
    const split = splitSettlements([
      normal(),
      antecipado(),
      antecipado({
        amountCents: 100000,
        originalAmountCents: 101000,
        feeCents: 1000,
        paymentDate: '2025-01-09',
      }),
      normal({ amountCents: 50000, paymentDate: '2024-07-17' }),
    ]);

    expect(split.regular).toEqual({
      count: 2,
      amountCents: 8464009 + 50000,
      unreadable: 0,
    });
    expect(split.anticipated).toEqual({
      count: 2,
      amountCents: 766455 + 100000,
      unreadable: 0,
      originalAmountCents: 778048 + 101000,
      feeCents: 11593 + 1000,
    });
    // Os dois fecham: nada a reclamar.
    expect(split.mismatches).toEqual([]);
  });

  /**
   * A CLASSIFICACAO E POR CAMPO, NAO POR ROTULO. Um repasse cujo `type` diz
   * "ANTECIPADO" mas que nao trouxe nenhum dos campos da antecipacao nao tem
   * o que conciliar — entra como normal ILEGIVEL, e a tela imprime "—". O
   * contrario tambem vale: campo de antecipacao presente basta.
   */
  it('classifica pelos campos da antecipacao, nunca pelo texto do type', () => {
    expect(isAnticipatedSettlement(antecipado())).toBe(true);
    expect(isAnticipatedSettlement(normal())).toBe(false);
    // So a taxa legivel ja e antecipacao.
    expect(isAnticipatedSettlement(item({ feeCents: 1 }))).toBe(true);
    // So o percentual tambem.
    expect(isAnticipatedSettlement(item({ feePercentage: 1.49 }))).toBe(true);

    const split = splitSettlements([
      item({ type: 'REPASSE_ANTECIPADO_DIARIO' }),
    ]);
    expect(split.regular).toEqual({
      count: 1,
      amountCents: null,
      unreadable: 1,
    });
    expect(split.anticipated.count).toBe(0);
    // Balde sem linha legivel soma `null`, nunca zero: R$ 0,00 seria afirmar
    // que nao entrou nada.
    expect(split.anticipated.amountCents).toBeNull();
  });

  it('linha antecipada que NAO FECHA aparece nomeada, com a diferenca', () => {
    const split = splitSettlements([
      antecipado(),
      // 101000 - 1000 = 100000, mas o parceiro publicou 99900: faltam R$ 1,00.
      antecipado({
        type: 'REPASSE_ANTECIPADO_DIARIO',
        amountCents: 99900,
        originalAmountCents: 101000,
        feeCents: 1000,
        paymentDate: '2025-01-09',
      }),
    ]);

    expect(split.mismatches).toEqual([
      {
        reason: 'DOES_NOT_ADD_UP',
        type: 'REPASSE_ANTECIPADO_DIARIO',
        paymentDate: '2025-01-09',
        originalAmountCents: 101000,
        feeCents: 1000,
        amountCents: 99900,
        differenceCents: 100,
      },
    ]);
    // A linha que nao fecha CONTINUA somando: esconder o numero seria trocar
    // um erro visivel por um rombo invisivel.
    expect(split.anticipated.count).toBe(2);
    expect(split.anticipated.amountCents).toBe(766455 + 99900);
  });

  it('antecipacao sem um dos TRES numeros e INCOMPLETE, nao "fecha"', () => {
    const split = splitSettlements([
      // Taxa ilegivel: nao da para conferir nada.
      antecipado({ feeCents: null }),
      // Sem o valor recebido, idem.
      antecipado({ amountCents: null, paymentDate: '2025-01-10' }),
    ]);

    expect(split.mismatches.map((entry) => entry.reason)).toEqual([
      'INCOMPLETE',
      'INCOMPLETE',
    ]);
    expect(split.mismatches[0].differenceCents).toBeNull();
    expect(split.anticipated.unreadable).toBe(1);
    // A soma das taxas ignora a ilegivel em vez de trata-la como zero.
    expect(split.anticipated.feeCents).toBe(11593);
  });

  it('carga vazia nao inventa zero em lugar nenhum', () => {
    expect(splitSettlements([])).toEqual({
      regular: { count: 0, amountCents: null, unreadable: 0 },
      anticipated: {
        count: 0,
        amountCents: null,
        unreadable: 0,
        originalAmountCents: null,
        feeCents: null,
      },
      mismatches: [],
    });
  });
});
